import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"
import { mentions, nameKey } from "../../journal/aliases"
import { hasHiddenMarker } from "../../journal/blocks"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Npcs } from "../../models/preparation"
import type { PublicPresentation } from "../../presentation/types"
import { publicOf } from "../journal/visibility"

/** O que impede ou segura a publicação da apresentação (DND-171). Revelar com outras palavras não é detectável: a revisão é do mestre. */

const refused = (excerpt: string, why: string) => new DomainError(400, `Tire “${excerpt}” antes de publicar: ${why}`, "PRIVATE_CONTENT")
const decoded = (text: string) => {
    try {
        return decodeURIComponent(text)
    } catch {
        // Percentual malformado: vale o texto como está.
        return text
    }
}
/** O endereço leva a algo que só quem está na campanha, ou só o mestre, pode abrir. */
function privateAddress(address: string): boolean {
    const plain = decoded(address)
    if (/\/api\/campaigns\//i.test(plain) || /\/campanhas\/[a-f0-9]{24}/i.test(plain)) return true
    if (/^\/?(?:campaigns|opex|sound-library)\//i.test(plain)) return true
    const key = /\/api\/upload\?(?:[^\s#]*&)?key=([^&\s#)]+)/i.exec(plain)?.[1]
    return !!key && isPrivateUploadKey(key)
}

/** Bloco secreto, link interno do Diário ou arquivo privado: nunca saem, nem com confirmação. */
export function requirePublicText({ synopsis, style }: Pick<PublicPresentation, "synopsis" | "style">) {
    for (const text of [synopsis, style]) {
        const block = /\[!\s*(?:segredo|revelar)[^\]\n]{0,40}\]?/i.exec(text)?.[0]
        if (block || hasHiddenMarker(text)) throw refused(block ?? "[!segredo]", "é um trecho que só você pode ler.")
        const link = /#diario(?:-nota|-imagem)?:[^\s)>\]]*/i.exec(decoded(text))?.[0]
        if (link) throw refused(link, "é um link interno do Diário.")
        const address = text.split(/[\s()<>"'[\]]+/).find(privateAddress)
        if (address) throw refused(address.slice(0, 120), "é o endereço de algo privado da campanha.")
    }
}

type Row = Pick<JournalEntryDoc, "_id" | "visibility" | "publication"> & { draft: Pick<JournalEntryDoc["draft"], "title" | "aliases" | "subject"> }
/** Nomes de registros que o grupo inteiro não vê, e que o texto cita. O que também é o nome de algo visível não conta. */
export async function hiddenNames(campaignId: string, { synopsis, style }: Pick<PublicPresentation, "synopsis" | "style">, session: ClientSession): Promise<string[]> {
    const text = `${synopsis}\n${style}`
    const rows = await JournalEntries.find({ campaignId, deletedAt: null })
        .select({ visibility: 1, "draft.title": 1, "draft.aliases": 1, "draft.subject": 1, "publication.title": 1, "publication.aliases": 1 })
        .session(session)
        .lean<Row[]>()
    const npcs = await Npcs.find({ campaignId, active: true }).select({ "statBlock.name": 1 }).session(session).lean()
    const open = new Set<string>(),
        hidden = new Map<string, string>(),
        shared = new Set<string>()
    for (const { visibility, publication, draft } of rows) {
        const read = visibility.mode === "party" ? publicOf({ visibility, publication }) : null
        if (read) for (const name of [read.title, ...(read.aliases ?? []).map((alias) => alias.name)]) open.add(nameKey(name))
        if (read && draft.subject?.kind === "npc") shared.add(String(draft.subject.id))
        for (const name of [draft.title, ...(draft.aliases ?? []).map((alias) => alias.name)]) if (name.trim()) hidden.set(nameKey(name), name)
    }
    for (const row of npcs) {
        const { name } = (row.statBlock ?? {}) as { name?: string }
        if (!name?.trim()) continue
        if (shared.has(String(row._id))) open.add(nameKey(name))
        else hidden.set(nameKey(name), name)
    }
    return [...hidden].flatMap(([key, name]) => (!open.has(key) && mentions(text, name) ? [name] : [])).sort((a, b) => a.localeCompare(b, "pt-BR"))
}

/** O mestre confirma os nomes que leu. Se surgir outro até a gravação, a pergunta volta. */
export const exposureStamp = (names: readonly string[]) => createHash("sha256").update(JSON.stringify(names.map(nameKey).sort())).digest("hex").slice(0, 32)
export async function requireConfirmed(campaignId: string, presentation: PublicPresentation, confirmed: string | null, session: ClientSession) {
    const names = await hiddenNames(campaignId, presentation, session)
    if (!names.length || confirmed === exposureStamp(names)) return
    const list = names.map((name) => `“${name}”`).join(", ")
    throw new DomainError(409, `O texto cita ${list}, que o grupo ainda não vê no Diário. Confirme para publicar assim mesmo.`, "MASTER_ONLY", { names, stamp: exposureStamp(names) })
}

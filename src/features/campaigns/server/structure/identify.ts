import { randomUUID } from "node:crypto"
import { z } from "zod"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { jsonOf } from "../../analysis/schema"
import { nameScore, relevantRecords, resolveTarget, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import { identifications, type IdentifyDoc } from "../../models/structure"
import { SHEET_KINDS, STRUCTURE_FAILURES } from "../../structure/constants"
import type { IdentificationDto, IdentifiedDto, IdentifyOptionDto } from "../../structure/dto"
import { occurrences, placesOf } from "../../structure/identify"
import { refBook, type RefKind } from "../../structure/refs"
import { identifyOutput, type structureIdentifySchema } from "../../structure/schema"
import { loadRecords } from "../analysis/records"
import { catalogByName } from "../journal/catalog"
import { mayRead, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { excerptOf } from "../world/records"
import { askStructurer } from "./ai"
import { StageError } from "./job"
import { identifyInstructions, identifyPrompt } from "./prompts"
import { wakeStructure } from "./wake"

/**
 * Quem é citado num texto do diário (DND-128). Nada é alterado aqui: os nomes conhecidos saem na hora, a IA acha o resto em
 * segundo plano e o mestre escolhe o que vira link.
 */
const KINDS: readonly string[] = ["character", ...SHEET_KINDS]
const stored = z.object({
    mentions: z.array(z.object({ text: z.string(), kind: z.string(), name: z.string(), claimed: z.string().nullable() })),
    relations: z.array(z.object({ entryId: z.string(), label: z.string() })),
})
type Stored = z.infer<typeof stored>

/** Registros que podem virar link, e o dono do texto, que nunca é sugerido nele mesmo. */
async function linkable(doc: Pick<IdentifyDoc, "campaignId" | "entryId">) {
    const all = (await loadRecords(doc.campaignId, null)).filter((record) => KINDS.includes(record.kind) && record.entry)
    return { records: all.filter((record) => record.entry!.id !== doc.entryId), own: all.find((record) => record.entry!.id === doc.entryId) }
}

export async function startIdentification(master: Master, input: z.infer<typeof structureIdentifySchema>): Promise<IdentificationDto> {
    const { settings } = await loadCampaignStructurer()
    const { available } = await structurerAvailability(settings)
    const doc: IdentifyDoc = {
        _id: randomUUID(),
        instance: instance(),
        campaignId: master.campaignId,
        ownerId: master.userId,
        entryId: input.entryId,
        text: input.text,
        // Sem o agente, os nomes já conhecidos ainda valem a pena.
        ...(available ? { state: "running" as const } : { state: "failed" as const, failure: "unavailable" as const }),
        attempts: 0,
        next: Date.now(),
        createdAt: new Date(),
    }
    await identifications().insertOne(doc)
    if (available) wakeStructure()
    return identificationDto(doc)
}

export async function readIdentification(master: Master, id: string): Promise<IdentificationDto> {
    const doc = await identifications().findOne({ _id: id, campaignId: master.campaignId, ownerId: master.userId })
    if (!doc) throw new DomainError(404, "Esta análise expirou. Peça outra.", "NOT_FOUND")
    if (doc.state === "running") wakeStructure()
    return identificationDto(doc)
}

/** Chamada paga, feita pelo worker. Os códigos são trocados por registros aqui: a lista pode mudar até o mestre abrir. */
export async function runIdentification(doc: IdentifyDoc, settings: CampaignStructurerSettings, signal: AbortSignal): Promise<Stored> {
    if (!(await mayRead(doc.campaignId, doc.ownerId))) throw new StageError("access", true)
    if (!(await structurerAvailability(settings)).available) throw new StageError("unavailable", true)
    const all = await loadRecords(doc.campaignId, null)
    const records = all.filter((record) => KINDS.includes(record.kind) && record.entry && record.entry.id !== doc.entryId)
    const near = relevantRecords(records, namesIn(doc.text), doc.text, 80)
    const book = refBook(near.map((record) => ({ id: record.entry!.id, kind: record.kind as RefKind, title: record.title, href: null })))
    const answer = await askStructurer({
        settings,
        userId: doc.ownerId,
        origin: "campaign-entity-linking",
        subject: doc.campaignId,
        key: `identify:${doc._id}:${doc.claim}`,
        signal,
        instructions: identifyInstructions(settings.structurer.instructions),
        prompt: identifyPrompt({ title: all.find((record) => record.entry?.id === doc.entryId)?.title ?? "", text: doc.text, book }),
    })
    const parsed = identifyOutput.safeParse(jsonOf(answer))
    if (!parsed.success) throw new StageError("invalid")
    return {
        // Só o que está mesmo escrito, e ainda sem link.
        mentions: parsed.data.mentions.flatMap(({ code, ...row }) => (occurrences(doc.text, row.text).length ? [{ ...row, claimed: (code && book.get(code)?.id) ?? null }] : [])),
        relations: parsed.data.relations.flatMap((row) => {
            const found = book.get(row.to.replace(/^\[\[|\]\]$/g, ""))
            return found && doc.entryId ? [{ entryId: found.id, label: row.label }] : []
        }),
    }
}

/** Candidatos a nome próprio, para escolher que registros mostrar à IA. */
const namesIn = (text: string) => [...new Set(text.match(/\p{Lu}[\p{L}'’-]+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}[\p{L}'’-]+)*/gu) ?? [])].slice(0, 300)

const optionOf = (record: WikiRecord): IdentifyOptionDto => ({ href: entryLink(record.kind, record.entry!.id), title: record.title, kind: record.kind, excerpt: excerptOf(record.entry!.body, 80) })

async function identificationDto(doc: IdentifyDoc): Promise<IdentificationDto> {
    const { records, own } = await linkable(doc)
    // Na ficha da Mira, “Mira” costuma ser ela mesma: ligar a outra de mesmo nome é escolha do mestre.
    const isOwn = (...names: string[]) => Boolean(own && names.some((name) => name && nameScore(name, own) === 1))
    const output = stored.safeParse(doc.output).data
    const rows = new Map<string, IdentifiedDto>()
    const add = (text: string, kind: JournalEntryKind | "catalog", name: string, found: { chosen: IdentifyOptionDto | null; options: IdentifyOptionDto[] }) => {
        const count = occurrences(doc.text, text).length
        if (count && !rows.has(text)) rows.set(text, { text, kind, name: name || text, count, ...(!found.chosen && found.options.length ? { places: placesOf(doc.text, text) } : {}), ...found })
    }
    // Primeiro o que já se conhece, pela grafia que está no texto.
    for (const record of records) {
        for (const name of record.names) {
            const written = findWritten(doc.text, name)
            if (!written) continue
            const twins = records.filter((other) => nameScore(name, other) === 1)
            add(written, record.kind, record.title, { chosen: twins.length === 1 && !isOwn(name) ? optionOf(record) : null, options: twins.map(optionOf) })
        }
    }
    const fresh = (output?.mentions ?? []).filter((row) => !rows.has(row.text))
    const catalog = await catalogByName(fresh.filter((row) => row.kind === "catalog").flatMap((row) => [row.text, row.name]))
    for (const row of fresh) {
        if (row.kind === "catalog") {
            const options = [row.text, row.name].map(nameKey).flatMap((key) => catalog.get(key) ?? [])
            const unique = options.filter((option, i) => options.findIndex((other) => other.href === option.href) === i)
            if (unique.length) add(row.text, "catalog", row.name, { chosen: unique.length === 1 ? unique[0]! : null, options: unique })
            continue
        }
        const peers = records.filter((record) => record.kind === row.kind || (row.kind === "npc" && record.kind === "character"))
        const claimed = row.claimed && peers.find((record) => record.entry!.id === row.claimed)
        const { target, options } = resolveTarget({ name: row.text, aliases: row.name ? [row.name] : [], claimed: claimed ? claimed.id : null }, peers)
        const list = [...new Set([...(target && target !== "new" ? [target] : []), ...options])].flatMap((id) => peers.find((record) => record.id === id) ?? []).map(optionOf)
        add(row.text, row.kind as JournalEntryKind, row.name, { chosen: target && target !== "new" && !isOwn(row.text, row.name) ? list[0]! : null, options: list })
    }
    const byEntry = new Map(records.map((record) => [record.entry!.id, record]))
    return {
        id: doc._id,
        state: doc.state,
        failure: doc.failure ? STRUCTURE_FAILURES[doc.failure] : null,
        mentions: [...rows.values()].sort((a, b) => doc.text.indexOf(a.text) - doc.text.indexOf(b.text)),
        relations: (output?.relations ?? []).flatMap((row) => {
            const record = byEntry.get(row.entryId)
            return record ? [{ entryId: row.entryId, kind: record.kind, title: record.title, label: row.label }] : []
        }),
    }
}

/** O nome como está escrito no texto, sem ligar para maiúsculas nem acentos; vazio se não aparece. */
export function findWritten(text: string, name: string): string {
    const key = nameKey(name)
    if (key.length < 3) return ""
    const length = key.split(" ").length
    const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)]
    for (let i = 0; i + length <= words.length; i++) {
        const last = words[i + length - 1]!
        const written = text.slice(words[i]!.index, last.index + last[0].length)
        if (nameKey(written) === key && occurrences(text, written).length) return written
    }
    return ""
}

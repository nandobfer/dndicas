import type { CopyVersion } from "../../adventures/constants"
import type { JournalEntryDoc, JournalVersionDoc } from "../../models/journal"
import type { SessionBlockDoc } from "../../models/session-prep"
import type { PlanContent } from "../../plan/types"
import { contentOf } from "../plan/plan"
import type { EntryText } from "./clean/journal"
import type { Source } from "./read"

/** Qual texto vale numa cópia (DND-146): o de antes do jogo ou o de agora. Módulo puro. */

/** `play`: mudou com o jogo e há como voltar. `lost`: mudou, e a cópia de antes já saiu do histórico. */
export type EntryChange = "none" | "play" | "lost"
export interface EntryBaseline {
    change: EntryChange
    /** O texto de antes do jogo; em `lost`, o único que existe é o de agora. */
    before: EntryText
    /** Há prova de que `before` é de antes da primeira partida. Sem ela, é só o texto mais antigo que restou. */
    dated?: true
}

const now = (doc: JournalEntryDoc): EntryText => ({ kind: doc.kind, content: doc.draft })
const past = (doc: JournalEntryDoc, { snapshot: { kind, ...content } }: JournalVersionDoc): EntryText => ({ kind: kind ?? doc.kind, content: { ...content, catalog: doc.draft.catalog ?? null } })

/** Cada versão guarda um texto que foi trocado e quando ele tinha sido salvo. */
export function entryBaseline(doc: JournalEntryDoc, versions: readonly JournalVersionDoc[], firstPlay: number | null, version: CopyVersion): EntryBaseline {
    const rows = [...versions].sort((a, b) => a.version - b.version)
    const same: EntryBaseline = { change: "none", before: now(doc) }
    if (version === "prepared") {
        const review = rows.find((row) => row.byReview)
        return review ? { change: "play", before: past(doc, review) } : same
    }
    // Sem partida ou sem nenhum texto trocado desde a criação, o de agora é o original.
    if (firstPlay === null || !rows.length || doc.updatedAt.getTime() <= firstPlay) return same
    const known = rows.filter((row) => row.publishedAt.getTime() <= firstPlay).at(-1)
    if (known) return { change: "play", before: past(doc, known), dated: true }
    return rows[0]!.version === 1 ? { change: "play", before: past(doc, rows[0]!) } : { change: "lost", before: now(doc) }
}

/** Nasceu do que o grupo viveu: vem desmarcada. Na versão original, também a que ainda não existia. */
export function bornInPlay(doc: JournalEntryDoc, firstPlay: number | null, version: CopyVersion): boolean {
    if (firstPlay === null || doc.createdAt.getTime() <= firstPlay) return false
    return version === "original" || (doc.draft.sources ?? []).length > 0
}

export const originalMissing = (source: Pick<Source, "original">) => (source.original ? null : "Esta campanha não tem plano original guardado: ele é salvo quando a história começa.")

export const planFor = (source: Pick<Source, "plan" | "original">, version: CopyVersion): PlanContent => contentOf(version === "original" ? source.original?.content : source.plan)

/** O roteiro de cada sessão: na versão original, o que ela tinha quando a primeira partida começou. */
export function blocksFor(source: Pick<Source, "campaignId" | "rows" | "scripts">, version: CopyVersion): SessionBlockDoc[] {
    const rows = source.rows.campaign_session_blocks
    if (version === "prepared" || !source.scripts.size) return rows
    const played = new Map<string, SessionBlockDoc>()
    const scenes = new Map<string, string>()
    for (const [sessionId, script] of source.scripts) {
        for (const scene of script.scenes) scenes.set(scene.id, sessionId)
        for (const { id, ...block } of script.blocks) played.set(id, { ...block, _id: id, campaignId: source.campaignId, updatedAt: script.createdAt })
    }
    const later = rows.filter((row) => !played.has(row._id) && !source.scripts.has(row.sessionId ?? "") && !scenes.has(row.sceneId ?? ""))
    return [...played.values(), ...later]
}

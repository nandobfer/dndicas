import { deployment } from "@/lib/integrations/deployment"
import { ok } from "@/lib/api/responses"
import { loadSessionTranscription, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import { sessions, transcripts, lines, edits, type LineDoc } from "../../../models/recordings"
import { normalizeSearch, PLAYER_FAILURE_MESSAGE, type LineHistory, type LinesPage, type SearchHit, type Transcript, type TranscriptLine } from "../../../recordings/transcript-types"
import { requireCampaignMember, missing } from "../../access"
import { requireAccess } from "@/features/perfix/server/access"
import { candidatesOf, loadCast } from "./attribution"
import { counters } from "./worker"

/**
 * Leituras da transcrição (DND-101). Mesmo acesso do detalhe da sessão: o dono sempre; os membros só com a sessão
 * compartilhada. Não depende do áudio: a transcrição continua legível depois que ele expira ou é excluído. O jogador
 * nunca recebe o texto original da máquina, sugestões não confirmadas, histórico nem códigos de falha.
 */
const headers = { "Cache-Control": "private, no-store" }
const PAGE = 200

/** Personagem efetivo: correção do mestre, senão o automático (que não vale se o falante foi corrigido). */
function characterOf(l: LineDoc) {
    if (l.edit && "character" in l.edit) return l.edit.character ?? null
    if (l.edit?.speaker && l.edit.speaker !== l.member) return null
    return l.auto?.character ?? null
}
export const effectiveText = (l: Pick<LineDoc, "edit" | "machine">) => l.edit?.text ?? l.machine.text

export function lineDto(l: LineDoc, owner: boolean): TranscriptLine {
    const character = characterOf(l)
    const base: TranscriptLine = {
        id: l._id,
        at: l.at,
        end: l.end,
        member: l.edit?.speaker ?? l.member,
        track: l.chunk.slice(0, l.chunk.lastIndexOf(":")),
        text: effectiveText(l),
        character: character ? { kind: character.kind, label: character.label, ...(owner && character.id ? { id: character.id } : {}) } : null,
        uncertain: [...l.uncertain],
        edited: !!l.edit && Object.keys(l.edit).length > 0,
    }
    if (!owner) return base
    return { ...base, machineText: l.machine.text, machineMember: l.member, suggestion: l.suggestion ?? null, revision: l.revision }
}

const cursorOf = (l: Pick<LineDoc, "at" | "_id">) => `${l.at}|${l._id}`
function parseCursor(value: string | null) {
    if (!value) return null
    const index = value.indexOf("|"),
        at = Number(value.slice(0, index))
    return index > 0 && Number.isFinite(at) ? { at, id: value.slice(index + 1) } : null
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export async function readTranscript(req: Request, id: string, user: string, parts: string[]) {
    const { campaign, member } = await requireCampaignMember(id, user),
        owner = campaign.ownerId === user && member.role === "owner"
    const [rid, , section, lineId, leaf] = parts
    const allowed = {
        instance: deployment("livekit").instance,
        campaignId: String(campaign._id),
        open: false,
        ...(owner ? {} : { visibility: "campaign" as const }),
    }
    const r = await sessions().findOne({ ...allowed, _id: rid })
    if (!r) throw missing()
    async function respond<T>(value: T) {
        // Como na entrega do áudio, revalida antes de devolver conteúdo: identidade efetiva, `campaigns.play`, vínculo,
        // papel do dono e a visibilidade, que pode ter mudado durante a leitura ("Tornar privada", membro removido).
        const actor = await requireAccess("campaigns.play")
        if (actor.userId !== user || actor.realUserId !== user) throw missing()
        const current = await requireCampaignMember(id, user)
        if (owner && (current.campaign.ownerId !== user || current.member.role !== "owner")) throw missing()
        if (!(await sessions().findOne({ ...allowed, _id: rid, revision: r!.revision }))) throw missing()
        return ok(value, { headers })
    }
    if (parts.length === 2) {
        const [t, { settings }] = await Promise.all([transcripts().findOne({ _id: rid }), loadSessionTranscription()])
        const c = await counters(rid!, settings.transcription.attempts)
        const dto: Transcript = {
            status: t?.status ?? "none",
            owner,
            revision: t?.revision ?? 0,
            total: c.total,
            done: c.done,
            pending: c.pending,
            failed: c.failed,
            expired: c.expired,
            skipped: c.skipped,
            tracks: c.tracks,
        }
        if (owner) {
            dto.failures = c.failures as Transcript["failures"]
            dto.agent = await transcriptionAvailability(settings.transcription)
            dto.candidates = candidatesOf(await loadCast(r.campaignId, rid!))
        } else if (c.failed || c.expired || c.skipped || t?.status === "failed") dto.message = PLAYER_FAILURE_MESSAGE
        return respond(dto)
    }
    if (section !== "lines") throw missing()
    if (parts.length === 5 && leaf === "history") {
        if (!owner) throw missing()
        const rows = await edits().find({ session: rid, line: lineId }).sort({ at: -1 }).limit(100).toArray()
        const history: LineHistory = rows.map((e) => ({ id: e._id, at: e.at, actor: "Mestre", changes: e.changes }))
        return respond(history)
    }
    if (parts.length !== 3) throw missing()
    const params = new URL(req.url).searchParams
    const term = normalizeSearch(params.get("q") ?? "")
        .trim()
        .slice(0, 100)
    if (params.has("q")) {
        if (term.length < 2) return respond<SearchHit[]>([])
        const rows = await lines()
            .find({ session: rid, search: { $regex: escape(term) } })
            .sort({ at: 1, _id: 1 })
            .limit(200)
            .toArray()
        return respond<SearchHit[]>(rows.map((l) => ({ id: l._id, at: l.at, excerpt: effectiveText(l).slice(0, 160) })))
    }
    const limit = Math.min(500, Math.max(1, Number(params.get("limit")) || PAGE))
    const after = (c: { at: number; id: string }, inclusive = false) => ({ $or: [{ at: { $gt: c.at } }, { at: c.at, _id: inclusive ? { $gte: c.id } : { $gt: c.id } }] })
    const before = (c: { at: number; id: string }) => ({ $or: [{ at: { $lt: c.at } }, { at: c.at, _id: { $lt: c.id } }] })
    const around = params.get("around"),
        time = params.has("at") ? Number(params.get("at")) : null
    let page: LinesPage
    if (around || (time !== null && Number.isFinite(time))) {
        // Janela em volta de uma linha (ocorrência da busca) ou de um horário (player): a última fala iniciada até ali.
        const anchor = around
            ? await lines().findOne({ _id: around, session: rid })
            : ((await lines().findOne({ session: rid, at: { $lte: time! } }, { sort: { at: -1, _id: -1 } })) ?? (await lines().findOne({ session: rid }, { sort: { at: 1, _id: 1 } })))
        if (!anchor) {
            if (around) throw missing()
            return respond<LinesPage>({ items: [], next: null, previous: null })
        }
        const half = Math.ceil(limit / 2),
            c = { at: anchor.at, id: anchor._id }
        const [older, newer] = await Promise.all([
            lines().find({ session: rid, ...before(c) }).sort({ at: -1, _id: -1 }).limit(half).toArray(),
            lines().find({ session: rid, ...after(c, true) }).sort({ at: 1, _id: 1 }).limit(half + 1).toArray(),
        ])
        const kept = newer.slice(0, half)
        page = {
            items: [...older.reverse(), ...kept].map((l) => lineDto(l, owner)),
            previous: older.length === half ? cursorOf(older[0]!) : null,
            next: newer.length > half ? cursorOf(kept.at(-1)!) : null,
        }
    } else if (params.has("before")) {
        const c = parseCursor(params.get("before"))
        if (!c) throw missing()
        const rows = await lines().find({ session: rid, ...before(c) }).sort({ at: -1, _id: -1 }).limit(limit + 1).toArray()
        const kept = rows.slice(0, limit).reverse()
        page = { items: kept.map((l) => lineDto(l, owner)), previous: rows.length > limit ? cursorOf(kept[0]!) : null, next: null }
    } else {
        const c = parseCursor(params.get("after"))
        const rows = await lines()
            .find({ session: rid, ...(c ? after(c) : {}) })
            .sort({ at: 1, _id: 1 })
            .limit(limit + 1)
            .toArray()
        const kept = rows.slice(0, limit)
        page = { items: kept.map((l) => lineDto(l, owner)), next: rows.length > limit ? cursorOf(kept.at(-1)!) : null, previous: null }
    }
    return respond(page)
}

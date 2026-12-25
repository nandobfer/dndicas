import mongoose, { type ClientSession } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { deployment } from "@/lib/integrations/deployment"
import { sessions, transcripts, tracks, chunks, lines, edits, people, events, type EditDoc, type LineDoc } from "../../../models/recordings"
import { NARRATION_LABEL, UNKNOWN_CHARACTER_LABEL, normalizeSearch, type CharacterRef } from "../../../recordings/transcript-types"
import { analyses } from "../../../models/session-analysis"
import { plays } from "../../../models/plays"
import { analysisIdOf } from "../../analysis/source"
import { requireCampaignOwner, missing } from "../../access"
import { notify } from "../realtime"
import { loadCast, type Cast } from "./attribution"
import { measureCampaign } from "../../telemetry"
import { agentAvailability, queueTranscript, wakeTranscripts } from "./worker"
import { effectiveText } from "./queries"

/**
 * Comandos da transcrição (DND-101), só do dono com a campanha ativa: iniciar, tentar de novo os trechos com falha,
 * corrigir uma linha e atribuir/confirmar o personagem numa seleção explícita. O texto da máquina nunca é reescrito;
 * a revisão da linha detecta conflito e o UUID da operação torna o comando idempotente.
 */

const character = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("narration") }),
    z.strictObject({ kind: z.enum(["character", "npc"]), id: z.string().min(1).max(100) }),
])
export const transcriptCommand = z.strictObject({ operation: z.uuid(), revision: z.int().nonnegative() })
export const lineCommand = z.strictObject({
    operation: z.uuid(),
    revision: z.int().nonnegative(),
    text: z.string().trim().max(4000, "Texto longo demais.").optional(),
    speaker: z.string().min(1).max(100).optional(),
    character: character.nullable().optional(),
})
export const attributionCommand = z
    .strictObject({
        operation: z.uuid(),
        lines: z
            .array(z.strictObject({ id: z.string().min(1).max(200), revision: z.int().nonnegative() }))
            .min(1)
            .max(200, "Selecione até 200 linhas."),
        character: character.nullable().optional(),
        confirm: z.literal(true).optional(),
    })
    .refine((v) => (v.confirm === true) !== (v.character !== undefined), { message: "Escolha atribuir ou confirmar as sugestões." })

const ACTIVE = ["queued", "running"]
const conflict = () => new DomainError(409, "A transcrição mudou. Atualize a sessão e tente novamente.")
const refuse = (): never => {
    throw conflict()
}
const scopeOf = (campaignId: string) => ({ instance: deployment("livekit").instance, campaignId })
const keyOf = (campaignId: string, operation: string) => `${deployment("livekit").instance}:${campaignId}:${operation}`
const labelOf = (c: CharacterRef | null | undefined) => (c === undefined ? null : c === null ? UNKNOWN_CHARACTER_LABEL : c.label)

function resolve(cast: Cast, input: z.infer<typeof character> | null): CharacterRef | null {
    if (!input) return null
    if (input.kind === "narration") return { kind: "narration", label: NARRATION_LABEL }
    const found = (input.kind === "character" ? cast.characters : cast.npcs).find((c) => c.id === input.id)
    if (!found) throw new DomainError(400, "Personagem ou NPC não encontrado nesta campanha.")
    return { kind: found.kind, id: found.id, label: found.label }
}

async function audit(user: string, campaignId: string, depois: Record<string, unknown>) {
    await recordAudit({ userId: user, entidade: "Campanha", entidadeId: campaignId, acao: "ATUALIZAR", depois }).catch(() => logger.warn("Falha na auditoria da transcrição."))
}

async function closedSession(campaignId: string, rid: string) {
    const r = await sessions().findOne({ ...scopeOf(campaignId), _id: rid, open: false })
    if (!r) throw missing()
    return r
}

/**
 * "Transcrever sessão". A entrada na fila e o registro da operação vão na mesma transação (DND-108): repetido, o pedido devolve a
 * primeira resposta mesmo que ela tenha se perdido. A revisão e o estado são conferidos nessa transação: uma mudança no meio do caminho
 * recusa o pedido.
 */
export async function startTranscript(...args: Parameters<typeof start>) {
    const { revision } = await measureCampaign("transcript.start", () => start(...args), { skip: (value) => value.replay })
    return { revision }
}
async function start(id: string, user: string, rid: string, input: z.infer<typeof transcriptCommand>) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const key = keyOf(campaignId, input.operation),
        kind = "transcript-start"
    const answered = async (session?: ClientSession) => {
        const previous = await events().findOne({ _id: key }, { session })
        if (!previous) return null
        if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw conflict()
        return { revision: previous.revision ?? 0, replay: true }
    }
    const previous = await answered()
    if (previous) return previous
    const r = await closedSession(campaignId, rid)
    if (r.audioStatus !== "available" || r.expiresAt <= Date.now()) throw new DomainError(409, "O áudio desta sessão não está mais disponível para transcrever.")
    const availability = await agentAvailability()
    if (!availability.available) throw new DomainError(409, "A transcrição de sessões está indisponível. Confira Integrações › Agentes.")
    let revision: number | undefined
    await queueTranscript(r, {
        start: {
            admit: async (current, session) => {
                // A transação pode repetir: vale só o que a última tentativa gravou.
                revision = undefined
                if (await answered(session)) return false
                if ((current?.revision ?? 0) !== input.revision || (current && !["disabled", "limit", "failed"].includes(current.status))) throw conflict()
                return true
            },
            record: async (session) => {
                revision = (await transcripts().findOne({ _id: rid }, { session }))?.revision ?? 0
                await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, revision, at: Date.now() }, { session })
            },
        },
    })
    // O mesmo pedido entrou na frente, ou o áudio deixou de estar disponível.
    if (revision === undefined) return (await answered()) ?? refuse()
    await audit(user, campaignId, { recording: rid, kind, revision })
    return { revision, replay: false }
}

/**
 * "Tentar de novo": só os trechos com falha ou pulados voltam à fila; concluídos e expirados nunca mudam (D3). A
 * revisão, as transições de trechos, faixas e sessão e o registro da operação vão numa só transação: uma queda no
 * meio não deixa trechos pendentes numa sessão parada, e a mesma operação pode ser repetida. O aviso sai depois.
 */
export async function retryTranscript(...args: Parameters<typeof retry>) {
    const { revision } = await measureCampaign("transcript.retry", () => retry(...args), { skip: (value) => value.replay })
    return { revision }
}
async function retry(id: string, user: string, rid: string, input: z.infer<typeof transcriptCommand>) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const key = keyOf(campaignId, input.operation),
        kind = "transcript-retry"
    // Operação já registrada (resposta perdida): devolve o resultado gravado antes das condições de uma tentativa nova,
    // que podem ter mudado depois (agente desligado, áudio expirado).
    const previous = await events().findOne({ _id: key })
    if (previous) {
        if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw conflict()
        return { revision: previous.revision ?? 0, replay: true }
    }
    const r = await closedSession(campaignId, rid)
    if (r.audioStatus !== "available" || r.expiresAt <= Date.now()) throw new DomainError(409, "O áudio desta sessão não está mais disponível para transcrever.")
    const availability = await agentAvailability()
    if (!availability.available) throw new DomainError(409, "A transcrição de sessões está indisponível. Confira Integrações › Agentes.")
    const result = await mongoose.connection.transaction(async (session) => {
        await requireCampaignOwner(campaignId, user, session)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw conflict()
            return { revision: previous.revision ?? 0, replay: true }
        }
        const t = await transcripts().findOne({ _id: rid }, { session })
        if (!t || t.revision !== input.revision || ACTIVE.includes(t.status)) throw conflict()
        const reopen = { session: rid, state: { $in: ["failed" as const, "skipped" as const] } }
        const failed = await chunks().distinct("segment", reopen, { session })
        await chunks().updateMany(reopen, { $set: { state: "pending", attempts: 0, next: 0 }, $unset: { code: 1 } }, { session })
        const broken = await tracks().updateMany({ session: rid, state: "partial", chunks: { $exists: false } }, { $set: { state: "pending", attempts: 0, next: 0 } }, { session })
        await tracks().updateMany({ _id: { $in: failed }, state: { $in: ["partial", "planned"] } }, { $set: { state: "planned", attempts: 0, next: 0 } }, { session })
        if (!failed.length && !broken.modifiedCount) throw new DomainError(409, "Não há trechos com falha para tentar de novo.")
        const revision = t.revision + 1
        await transcripts().updateOne({ _id: rid, revision: t.revision }, { $set: { status: "queued", next: 0, queuedAt: Date.now(), updatedAt: Date.now() }, $inc: { revision: 1 }, $unset: { startedAt: 1, finishedAt: 1 } }, { session })
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, revision, at: Date.now() }, { session })
        return { revision, replay: false }
    })
    if (!result.replay) {
        await audit(user, campaignId, { recording: rid, kind, revision: result.revision })
        await notify(r, "transcript", false, false)
        wakeTranscripts()
    }
    return result
}

type Change = EditDoc["changes"][number]

/** A análise já iniciada (DND-103) fica desatualizada; reprocessar é decisão do mestre. */
async function outdateAnalysis(campaignId: string, rid: string, session: ClientSession) {
    // A análise de uma partida tem um id só, em geral o da primeira gravação: as demais chegam a ela pela partida.
    const linked = await plays().find({ campaignId, recordings: rid }, { session }).toArray()
    const ids = new Set([rid])
    for (const play of linked) ids.add(await analysisIdOf(play, session))
    await analyses().updateMany({ _id: { $in: [...ids] }, campaignId, status: { $ne: "disabled" } }, { $set: { stale: true }, $inc: { revision: 1 } }, { session })
}

/** Correção de uma linha: texto, falante e personagem, com histórico. */
export async function editLine(id: string, user: string, rid: string, lineId: string, input: z.infer<typeof lineCommand>) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const r = await closedSession(campaignId, rid)
    const cast = await loadCast(campaignId, rid)
    const key = keyOf(campaignId, input.operation)
    const result = await mongoose.connection.transaction(async (session) => {
        await requireCampaignOwner(campaignId, user, session)
        const previous = await edits().findOne({ operation: key }, { session })
        if (previous) {
            if (previous.actor !== user || previous.session !== rid || previous.line !== lineId || previous.kind !== "edit") throw conflict()
            return { revision: previous.revision, changes: [] as Change[] }
        }
        const line = await lines().findOne({ _id: lineId, session: rid }, { session })
        if (!line) throw missing()
        if (line.revision !== input.revision) throw conflict()
        const edit: NonNullable<LineDoc["edit"]> = { ...line.edit }
        const changes: Change[] = []
        if (input.text !== undefined && input.text !== effectiveText(line)) {
            changes.push({ field: "text", before: effectiveText(line), after: input.text })
            edit.text = input.text
        }
        if (input.speaker !== undefined && input.speaker !== (line.edit?.speaker ?? line.member)) {
            const valid = await people().findOne({ session: rid, member: input.speaker }, { session })
            if (!valid) throw new DomainError(400, "Participante não encontrado nesta sessão.")
            changes.push({ field: "speaker", before: line.edit?.speaker ?? line.member, after: input.speaker })
            edit.speaker = input.speaker
        }
        if (input.character !== undefined) {
            const next = resolve(cast, input.character)
            const current = line.edit && "character" in line.edit ? line.edit.character : (line.auto?.character ?? undefined)
            if (labelOf(current) !== labelOf(next) || current?.id !== next?.id || !(line.edit && "character" in line.edit)) {
                changes.push({ field: "character", before: labelOf(current), after: labelOf(next) })
                edit.character = next
            }
        }
        if (!changes.length) return { revision: line.revision, changes }
        const revision = line.revision + 1
        const saved = await lines().updateOne(
            { _id: lineId, revision: line.revision },
            { $set: { edit, search: normalizeSearch(edit.text ?? line.machine.text), attributed: "character" in edit || !!line.auto }, $inc: { revision: 1 } },
            { session },
        )
        if (!saved.modifiedCount) throw conflict()
        await edits().insertOne({ _id: `${key}:${lineId}`, operation: key, session: rid, line: lineId, actor: user, at: Date.now(), revision, kind: "edit", changes }, { session })
        await transcripts().updateOne({ _id: rid }, { $inc: { revision: 1 } }, { session })
        await outdateAnalysis(campaignId, rid, session)
        return { revision, changes }
    })
    if (result.changes.length) {
        await audit(user, campaignId, { recording: rid, line: lineId, fields: result.changes.map((c) => c.field) })
        await notify(r, "transcript-edit", false, false)
    }
    return { revision: result.revision }
}

/** Atribui um personagem ou confirma as sugestões, só nas linhas escolhidas (nunca localizar e substituir). */
export async function attributeLines(id: string, user: string, rid: string, input: z.infer<typeof attributionCommand>) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const r = await closedSession(campaignId, rid)
    const cast = await loadCast(campaignId, rid)
    const key = keyOf(campaignId, input.operation)
    const kind = input.confirm ? "confirm" : "attribution"
    const target = input.confirm ? undefined : resolve(cast, input.character ?? null)
    const result = await mongoose.connection.transaction(async (session) => {
        await requireCampaignOwner(campaignId, user, session)
        const previous = await edits().find({ operation: key }, { session }).toArray()
        if (previous.length) {
            if (previous.some((p) => p.actor !== user || p.session !== rid || p.kind !== kind)) throw conflict()
            return previous.map((p) => ({ id: p.line, revision: p.revision }))
        }
        const ids = [...new Set(input.lines.map((l) => l.id))]
        const docs = await lines().find({ _id: { $in: ids }, session: rid }, { session }).toArray()
        if (docs.length !== ids.length) throw missing()
        const out: { id: string; revision: number }[] = []
        for (const line of docs) {
            if (input.lines.find((l) => l.id === line._id)!.revision !== line.revision) throw conflict()
            let next: CharacterRef | null
            if (input.confirm) {
                const s = line.suggestion
                if (!s || s.kind === "unknown") continue
                const exists = s.kind === "narration" || [...cast.characters, ...cast.npcs].some((c) => c.id === s.id && c.kind === s.kind)
                if (!exists) continue
                next = { kind: s.kind, ...(s.id ? { id: s.id } : {}), label: s.label }
            } else next = target ?? null
            const current = line.edit && "character" in line.edit ? line.edit.character : (line.auto?.character ?? undefined)
            const revision = line.revision + 1
            const saved = await lines().updateOne({ _id: line._id, revision: line.revision }, { $set: { "edit.character": next, attributed: true }, $inc: { revision: 1 } }, { session })
            if (!saved.modifiedCount) throw conflict()
            await edits().insertOne(
                {
                    _id: `${key}:${line._id}`,
                    operation: key,
                    session: rid,
                    line: line._id,
                    actor: user,
                    at: Date.now(),
                    revision,
                    kind,
                    changes: [{ field: "character", before: labelOf(current), after: labelOf(next) }],
                },
                { session },
            )
            out.push({ id: line._id, revision })
        }
        if (out.length) {
            await transcripts().updateOne({ _id: rid }, { $inc: { revision: 1 } }, { session })
            await outdateAnalysis(campaignId, rid, session)
        }
        return out
    })
    if (result.length) {
        await audit(user, campaignId, { recording: rid, lines: result.map((l) => l.id), fields: ["character"], kind })
        await notify(r, "transcript-edit", false, false)
    }
    return { lines: result }
}

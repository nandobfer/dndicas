import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { StoryCalendar } from "../../arcs/calendar"
import { ARC_LIMITS as L, type Certainty } from "../../arcs/constants"
import type { SpanInput, StoryDateInput } from "../../arcs/schema"
import { storyDates, storyTimes, timeSpans, type TimeSpanDoc } from "../../models/arcs"
import type { Master } from "../materials/access"
import { advance, arcConflict, arcGone, checkLinks, writeStory } from "./write"

/** Calendário, trechos de tempo e datas (DND-141). As horas gravadas nunca dependem do calendário. */
const full = (what: string) => new DomainError(400, `A campanha guarda no máximo ${what}.`, "LIMIT")

export async function saveCalendar(master: Master, revision: number, operation: string, calendar: StoryCalendar) {
    await writeStory(master, operation, { action: "calendario" }, async ({ viewer, session }) => {
        const saved = await storyTimes().updateOne({ _id: viewer.campaignId, revision }, { $set: { calendar }, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw arcConflict()
    })
}

/** Uma sessão tem um tempo só. */
const oneTime = () => new DomainError(409, "Esta sessão já tem um tempo registrado. Corrija-o em vez de somar outro.", "SPAN_EXISTS")

/** `revision` nula: cria, com o id do próprio pedido. */
export async function saveSpan(master: Master, id: string, revision: number | null, operation: string, input: SpanInput) {
    await writeStory(master, operation, { action: revision === null ? "registrar-tempo" : "corrigir-tempo", id }, async ({ viewer: { campaignId }, session, seq }) => {
        const before = await timeSpans().findOne({ _id: id }, { session })
        if (revision === null ? before : before?.campaignId !== campaignId) throw revision === null ? arcConflict() : arcGone("Este trecho de tempo")
        if (before && before.revision !== revision) throw arcConflict()
        await checkLinks(campaignId, input, before, session)
        if (input.playId && (await timeSpans().findOne({ campaignId, playId: input.playId, _id: { $ne: id } }, { session, projection: { _id: 1 } }))) throw oneTime()
        if (before) return void (await timeSpans().updateOne({ _id: id }, { $set: { ...input, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session }))
        if ((await timeSpans().countDocuments({ campaignId }, { session })) >= L.spans) throw full(`${L.spans} trechos de tempo`)
        await timeSpans().insertOne(newSpan(campaignId, id, seq, input), { session })
    })
}
const newSpan = (campaignId: string, _id: string, order: number, input: SpanInput): TimeSpanDoc => ({ _id, campaignId, ...input, order, revision: 1, updatedAt: Date.now() })

export async function removeSpan(master: Master, id: string, revision: number, operation: string) {
    await writeStory(master, operation, { action: "excluir-tempo", id }, async ({ viewer: { campaignId }, session }) => {
        if (!(await timeSpans().deleteOne({ _id: id, campaignId, revision }, { session })).deletedCount) throw arcConflict()
    })
}

export async function saveDate(master: Master, id: string, revision: number | null, operation: string, input: StoryDateInput) {
    await writeStory(master, operation, { action: revision === null ? "registrar-data" : "corrigir-data", id }, async ({ viewer: { campaignId }, session }) => {
        const before = await storyDates().findOne({ _id: id }, { session })
        if (revision === null ? before : before?.campaignId !== campaignId) throw revision === null ? arcConflict() : arcGone("Esta data")
        if (before && before.revision !== revision) throw arcConflict()
        await checkLinks(campaignId, input, before, session)
        if (before) return void (await storyDates().updateOne({ _id: id }, { $set: { ...input, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session }))
        if ((await storyDates().countDocuments({ campaignId }, { session })) >= L.dates) throw full(`${L.dates} datas`)
        await storyDates().insertOne({ _id: id, campaignId, ...input, revision: 1, updatedAt: Date.now() }, { session })
    })
}
export async function removeDate(master: Master, id: string, revision: number, operation: string) {
    await writeStory(master, operation, { action: "excluir-data", id }, async ({ viewer: { campaignId }, session }) => {
        if (!(await storyDates().deleteOne({ _id: id, campaignId, revision }, { session })).deletedCount) throw arcConflict()
    })
}

/** Qual trecho, de qual criação e em que revisão. Excluído e registrado de novo, ele recomeça na revisão 1, até com o mesmo id; `order` nunca se repete. */
export const spanVersion = (id: string, { order, revision }: Pick<TimeSpanDoc, "order" | "revision">) => `${id}:${order}:${revision}`

export type SpanChange = { id: string; revision: number; was: { hours: number | null; certainty: Certainty } | null }
/** Troca o tempo de uma sessão, ou o cria. Dentro da transação de quem chama, com a contagem já avançada. */
export async function putPlayTime(campaignId: string, playId: string, id: string, order: number, hours: number, certainty: Certainty, session: ClientSession): Promise<SpanChange> {
    const known = await timeSpans().findOne({ campaignId, playId }, { session })
    if (!known) {
        await timeSpans().insertOne(newSpan(campaignId, id, order, { kind: "session", title: "", hours, certainty, note: "", playId, entryId: null, routeId: null }), { session })
        return { id, revision: 1, was: null }
    }
    await timeSpans().updateOne({ _id: known._id }, { $set: { hours, certainty, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    return { id: known._id, revision: known.revision + 1, was: { hours: known.hours, certainty: known.certainty } }
}

/**
 * "Quanto tempo passou na história?" do encerramento. Vazio tira o que havia; o mesmo valor não muda nada. `seen`: a versão do trecho que o
 * mestre via (nula: não havia), porque ele também se corrige no calendário, sem mudar a revisão do encerramento.
 */
export async function closePlayTime(campaignId: string, playId: string, id: string, hours: number | null, seen: string | null, session: ClientSession): Promise<boolean> {
    const known = await timeSpans().findOne({ campaignId, playId }, { session })
    if ((known?.hours ?? null) === hours) return false
    if ((known ? spanVersion(known._id, known) : null) !== seen) throw new DomainError(409, "O tempo desta sessão mudou em outra janela. Confira qual vale antes de salvar.", "REVISION_CONFLICT")
    const order = await advance(campaignId, session)
    if (hours === null) await timeSpans().deleteOne({ _id: known!._id }, { session })
    else await putPlayTime(campaignId, playId, id, order, hours, "exact", session)
    return true
}
export async function playTime(campaignId: string, playId: string): Promise<{ elapsed: number | null; elapsedVersion: string | null }> {
    const span = await timeSpans().findOne({ campaignId, playId }, { projection: { hours: 1, order: 1, revision: 1 } })
    return { elapsed: span?.hours ?? null, elapsedVersion: span ? spanVersion(span._id, span) : null }
}

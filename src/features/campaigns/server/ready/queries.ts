import { castMembers } from "../../models/cast"
import { markIdOf, markOf, readyMarks, type ReadyRunDoc } from "../../models/ready"
import type { ReadyDto, ReadyEstimateDto, ReadyRunDto } from "../../ready/dto"
import { resultOf, unmarked } from "../../ready/rules"
import type { ReadyScope } from "../../ready/schema"
import { estimateCast } from "../cast/queries"
import type { Master } from "../materials/access"
import { estimatePreps } from "../session-prep/queries"
import { prepInput, selectSteps, type Scope } from "./plan"
import { loadReady } from "./sources"

/** Leituras da conferência (DND-138), só para o mestre. */

const total = (rows: readonly (number | null | undefined)[]) => (rows.includes(null) ? null : rows.reduce<number>((sum, usd) => sum + (usd ?? 0), 0))
const runDto = (run: ReadyRunDoc): ReadyRunDto => ({
    id: run.operation,
    level: run.level,
    state: run.state,
    limitUsd: run.limitUsd,
    usd: total(run.steps.map((step) => step.usd)),
    steps: run.steps.map((step) => ({ key: step.key, name: step.name, state: step.state, note: step.note, result: resultOf(step, run.level) })),
    startedAt: new Date(run.startedAt).toISOString(),
})

export async function readReady(master: Master, sessionId: string): Promise<ReadyDto> {
    const { sources, items, marks, linked, run } = await loadReady(master, sessionId)
    const { prep } = sources
    const fresh = prep.canEdit ? unmarked(items, marks) : []
    // Guarda de que roteiro cada recurso pronto saiu, para reconhecer uma mudança depois. Não é um aceite do mestre.
    if (fresh.length)
        await readyMarks().bulkWrite(fresh.map(({ key, stamp }) => ({ updateOne: { filter: { _id: markIdOf(sessionId, key, linked.get(key)) }, update: { $setOnInsert: { ...markOf(master.campaignId, sessionId, key, linked.get(key)), stamp, auto: true } }, upsert: true } })), { ordered: false })
    return {
        campaignId: master.campaignId,
        sessionId,
        title: prep.session.title,
        canEdit: prep.canEdit,
        lived: prep.session.lived,
        route: prep.route?.key ?? null,
        scenes: prep.scenes.map(({ id, title, played }) => ({ id, title, played, out: !!prep.route?.scenes.find((scene) => scene.id === id)?.out })),
        items,
        run: run && runDto(run),
    }
}

/** O que uma rodada faria agora, com o preço do que tem preço. O resto aparece como "sem estimativa", nunca como zero. */
export async function estimateReady(master: Master, sessionId: string, scope: ReadyScope & Pick<Scope, "coordinated">): Promise<ReadyEstimateDto> {
    const state = await loadReady(master, sessionId)
    const { script, cast: people, places: lots, waiting, documents, images } = await selectSteps(master, sessionId, state, scope)
    const cast = people.filter((step) => step.state === "pending")
    const places = lots.filter((step) => step.state === "pending")
    const steps = script ? [script] : [...cast, ...documents, ...places]
    const members = cast.length ? await castMembers().find({ campaignId: master.campaignId, _id: { $in: cast.map((step) => step.key.slice("cast:".length)) } }, { projection: { revision: 1 } }).toArray() : []
    const [text, sheets] = await Promise.all([
        script ? prepInput(master, state.sources.prep).then((input) => estimatePreps(master, input)) : null,
        members.length ? estimateCast(master, sessionId, { items: members.map((doc) => ({ id: doc._id, revision: doc.revision })), images }) : null,
    ])
    const drawing = waiting.filter((step) => ["working", "plan"].includes(state.sources.drafts.get(step.key.slice("place:".length))?.phase ?? "")).length
    const maps = scope.level === "full" ? places.length + drawing : 0
    const parts: ReadyEstimateDto["parts"] = [
        ...(text ? [{ key: "script" as const, label: "Roteiro da sessão", count: 1, usd: text.usd }] : []),
        ...(sheets ? [{ key: "sheets" as const, label: sheets.fixes ? "Fichas a escrever ou corrigir, no máximo" : "Fichas escritas pela IA, com correção se precisar", count: sheets.writes + sheets.fixes, usd: sheets.usd }] : []),
        ...(sheets?.images ? [{ key: "images" as const, label: "Retratos gerados", count: sheets.images, usd: null }] : []),
        ...(places.length && !maps ? [{ key: "search" as const, label: "Lugares a procurar no que já existe", count: places.length, usd: 0 }] : []),
        ...(maps ? [{ key: "maps" as const, label: "Mapas gerados, no máximo", count: maps, usd: null }] : []),
        ...(documents.length ? [{ key: "documents" as const, label: "Registros de documento", count: documents.length, usd: 0 }] : []),
    ]
    return { pending: steps.length, parts, usd: parts.reduce((sum, part) => sum + (part.usd ?? 0), 0), partial: parts.some((part) => part.usd === null), unknownRest: script !== null }
}

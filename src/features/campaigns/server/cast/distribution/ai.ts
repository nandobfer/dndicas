import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { logger } from "@/lib/logger"
import { marksOf } from "../../../battlemaps/terrain"
import { gridToWorld, type Point } from "../../../maps/geometry"
import { isAnalysing, type AnalysisFailure } from "../../../cast/distribution/constants"
import { isCurrent } from "../../../cast/distribution/reconcile"
import { shareTokens } from "../../../cast/distribution/resolve"
import { placementOutput, type PlacementOutput } from "../../../cast/distribution/schema"
import type { Occurrence, OccurrenceRecord, Proposal } from "../../../cast/distribution/types"
import { distributions, type AnalysisResult, type DistributionAnalysis, type DistributionDoc } from "../../../models/cast-distribution"
import { structureStages } from "../../../models/structure"
import type { StructureFailure } from "../../../structure/constants"
import { ownerTransaction } from "../../journal/entries"
import { sha256 } from "../../materials/job"
import { payStage, stageId, type StageRequest } from "../../structure/ai"
import { CHARS_PER_TOKEN, priceOf } from "../../structure/costs"
import { LostLease, StageError } from "../../structure/job"
import { announceScene, newTokenId, saveRecords, writeTokens } from "./apply"
import { loadBoard, loadDistribution, planScene, recordOf, sideIn, type Distribution, type SceneBoard } from "./load"
import { placementInstructions, placementPrompt, type PersonRow } from "./prompts"

/**
 * Posicionamento com IA (DND-157): um pedido por mapa. A resposta é só uma proposta: o servidor confere cada casa e as regras do encontro
 * antes de gravar, e recusa tudo se a cena mudou enquanto a IA pensava.
 */
export const PLACEMENT_ORIGIN = "campaign-cast-placement"
const STAGE = "placement"
const FEATURES: Record<string, string> = { object: "Objeto", water: "Água", chasm: "Abismo" }
const ARRIVALS = ["entry", "mouth", "stairs", "hatch", "arrival"]
/** Casas do desenho. Acima disso o mapa não cabe num pedido. */
const DRAWING = 12_000
export const modelOf = ({ structurer }: CampaignStructurerSettings) => (structurer.provider && structurer.model ? `${structurer.provider}/${structurer.model}` : null)

/** Parada que só existe aqui: nenhuma delas se resolve repetindo o pedido. */
export class PlacementError extends Error {
    constructor(readonly code: Extract<AnalysisFailure, "size" | "changed" | "estimate">) {
        super(code)
    }
}

export interface Placement {
    request: StageRequest
    /** Impressão da cena inteira: outra, ela mudou depois da análise. */
    key: string
    /** Impressão deste pedido, com as instruções do agente: é o que a estimativa mostrou e o que se paga. */
    quote: string
    /** Roteiro, mapa e paredes em que as propostas valem. */
    basis: string
    /** Código de cada token pedido e as ocorrências que ele atende. */
    people: Map<string, Occurrence[]>
    /** Os outros já têm resposta para esta cena: só estes faltam. */
    partial: boolean
    /** O que a resposta diz de cada ocorrência, já como proposta. */
    read: (output: PlacementOutput) => Map<string, Proposal>
}
/** Nulo: ninguém para posicionar. `expected`: conta também quem ainda vai ganhar ficha, só para estimar. */
export async function placementOf(state: Distribution, board: SceneBoard, own: string, session: ClientSession, expected = false): Promise<Placement | null> {
    const { scene, tokens, ground, basis } = board, { survey, plan } = ground
    if (scene.blocked === "playing" || scene.blocked === "played" || !survey) return null
    const now = new Map(planScene(state, board, { direct: true, newId: newTokenId }).outcomes.map((row) => [row.key, row]))
    const groups = shareTokens(state.occurrences).filter((group) => {
        if (group[0]!.sceneId !== scene.sceneId) return false
        const rows = group.map(({ key }) => now.get(key)!)
        // O token que o mestre ajustou ou publicou não se pede.
        if (rows.some(({ situation, reason }) => situation === "present" || reason === "conflict")) return false
        return rows.some(({ situation, reason }) => ["placed", "review", ...(expected ? ["waiting-sheet"] : [])].includes(situation) || reason === "cited" || reason === "away")
    })
    if (!groups.length) return null
    const rows = survey.drawing()
    if (rows.length * (rows[0]?.length ?? 0) > DRAWING) throw new PlacementError("size")

    const cell = (p: Point) => {
        const { column, row } = survey.cellOf(p)
        return `coluna ${column}, linha ${row}`
    }
    const area = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => `${cell(gridToWorld(plan!.grid, { x: x + 0.5, y: y + 0.5 }))} até ${cell(gridToWorld(plan!.grid, { x: x + w - 0.5, y: y + h - 0.5 }))}`
    const marked = state.encounters.filter((row) => row.sceneId === scene.sceneId && row.mapKey === scene.mapKey).flatMap((row) => row.areas)
    const landmarks = [
        ...(plan ? marksOf(plan.layout) : []).flatMap((mark) => {
            const place = mark.box ? area(mark.box) : `perto de ${cell(gridToWorld(plan!.grid, mark.at))}`
            if (mark.kind === "room") return `Sala "${mark.name}": ${place}`
            if (mark.kind === "feature") return `${FEATURES[mark.detail!] ?? "Elemento"} "${mark.name}": ${place}`
            if (mark.kind === "barrier") return `Barreira "${mark.name}": ${place}`
            if (mark.kind === "access") return `${ARRIVALS.includes(mark.detail!) ? "Entrada" : "Passagem"}: ${cell(gridToWorld(plan!.grid, mark.at))}`
            return []
        }),
        ...marked.map((row) => `Área marcada "${row.name || row.kind}" (${row.kind}): ${cell(row.at)} até ${cell({ x: row.at.x + row.width, y: row.at.y + row.height })}`),
    ]
    const barriers = [...survey.barriers(), ...ground.doors.map(({ at, state: door }) => `Porta ${door}: ${cell(at)}`)]
    const { grid } = scene
    const ask = (asked: typeof groups) => {
        const used = new Set(asked.flatMap((group) => group.map((row) => row.placeId)))
        const places = board.script.filter((place) => used.has(place.id))
        // O que nós mesmos pusemos não é ponto fixo: repetir a análise sem outra mudança reaproveita a resposta.
        const ours = new Set(asked.flatMap((group) => group.flatMap(({ key }) => now.get(key)!.tokenId ?? [])))
        const fixed = tokens.flatMap(({ id, value }) => (value && !ours.has(id) && value.kind !== "pseudo" ? [`"${value.name}": ${cell(value.position)}, ocupa ${Math.ceil(sideIn(grid)(value))}`] : [])).sort()
        const people = asked.map((group, i): PersonRow => {
            const lead = group[0]!
            return {
                code: `P${i + 1}`,
                name: lead.name,
                side: lead.side,
                places: places.flatMap((place, n) => (group.some((row) => row.placeId === place.id) ? [n + 1] : [])),
                rules: [lead.encounterId && "participa do encontro", lead.waveId && "chega depois, como reforço", lead.mark && `posição marcada pelo mestre: ${cell(lead.mark.position)}`, lead.encounterId && lead.hidden && "começa escondido", recordOf(state, lead.key).decision === "in" && "o mestre confirmou que ele está na cena"].filter((row): row is string => !!row),
            }
        })
        return placementPrompt({
            places,
            map: `${rows[0]?.length ?? 0} colunas por ${rows.length} linhas; cada casa vale ${grid.distance} ${grid.unit}. "." livre, "~" evitar, "#" parede ou obstáculo.${survey.planned ? "" : " Sem planta: as paredes e os objetos da imagem podem não estar no desenho."}`,
            rows,
            barriers,
            landmarks,
            fixed,
            people,
        })
    }
    const answered = (row: Occurrence) => {
        const { proposal } = recordOf(state, row.key)
        return !!proposal && isCurrent(proposal, scene.sceneId, basis)
    }
    // Quem já tem resposta para esta mesma cena não é pedido de novo, a não ser que o mestre repita a análise inteira.
    const missing = groups.filter((group) => !group.every(answered))
    const partial = missing.length > 0 && missing.length < groups.length
    const asked = partial ? missing : groups
    const whole = ask(groups)
    const request = { instructions: placementInstructions(own), prompt: partial ? ask(asked) : whole }
    const quote = sha256(basis, "\0", request.instructions, "\0", request.prompt)
    const people = new Map(asked.map((group, i) => [`P${i + 1}`, group]))
    const read = (output: PlacementOutput) => {
        const out = new Map<string, Proposal>()
        for (const { code, presence, cell: at, hidden, reason, sure } of output.people) {
            const group = people.get(code), lead = group?.[0]
            // Código desconhecido ou repetido não conta.
            if (!group || !lead || out.has(lead.key)) continue
            const stays = presence === "here" || presence === "later"
            const position = stays && at ? survey.pointAt(at[0], at[1]) : null
            // Está na cena, mas sem dizer onde: só serve se o encontro já marcou o lugar.
            if (stays && !position && !lead.mark && !lead.entry) continue
            for (const row of group) out.set(row.key, { id: quote, basis, sceneId: scene.sceneId, presence, position, hidden, reason, sure })
        }
        return out
    }
    return { request, key: sha256(basis, "\0", whole), quote, basis, people, partial, read }
}

/** Uma resposta que não serve para ninguém não vale como paga: repetir precisa poder perguntar de novo. */
const answerOf = ({ read }: Placement) => placementOutput.refine((output) => read(output).size > 0)
/** A impressão do mapa entra na etapa: o mesmo texto com outra parede é outro pedido. */
const stageOf = ({ basis }: Placement) => `${STAGE}:${basis}`
/** Resposta deste pedido que já foi paga. */
const paidFor = async (campaignId: string, placement: Placement) => {
    const row = await structureStages().findOne({ _id: stageId(campaignId, stageOf(placement), placement.request) }, { projection: { output: 1 } })
    return !!row && answerOf(placement).safeParse(row.output).success
}
const PERSON = 110
export async function estimatePlacement(campaignId: string, settings: CampaignStructurerSettings, placement: Placement) {
    const { request, people } = placement
    if (await paidFor(campaignId, placement)) return { reused: true, usd: 0 }
    const [usd = null] = await priceOf(settings, [[{ input: Math.ceil((request.instructions.length + request.prompt.length) / CHARS_PER_TOKEN), output: 60 + people.size * PERSON }]])
    return { reused: false, usd }
}

export interface AnalysisJob {
    doc: DistributionDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const mine = ({ doc, claim }: AnalysisJob) => ({ _id: doc._id, claim, busy: true })
/** `result`: a análise terminou, e o pedido dela passa a contá-la na mesma gravação. */
async function markAnalysis(job: AnalysisJob, { sceneId, lot }: DistributionAnalysis, set: Partial<DistributionAnalysis>, result?: AnalysisResult) {
    const fields = Object.fromEntries(Object.entries(set).map(([name, value]) => [`analyses.$.${name}`, value]))
    const saved = await distributions().updateOne(
        { ...mine(job), "analyses.sceneId": sceneId },
        { $set: { ...fields, "analyses.$.at": Date.now() }, ...(result && lot ? { $push: { "lots.$[lot].results": result } } : {}) },
        result && lot ? { arrayFilters: [{ "lot.id": lot }] } : {},
    )
    if (!saved.matchedCount) throw new LostLease()
}
const FAILURES: Partial<Record<StructureFailure, AnalysisFailure>> = { timeout: "timeout", provider: "provider", invalid: "invalid", unavailable: "unavailable", access: "access", interrupted: "interrupted" }
const analysisFailure = (error: unknown): AnalysisFailure => (error instanceof PlacementError ? error.code : ((error instanceof StageError && FAILURES[error.code]) || "internal"))

/** Uma análise nunca se repete sozinha: qualquer falha depois do envio pode ter sido cobrada, e só o mestre decide pagar de novo. */
export async function analyseScene(job: AnalysisJob, analysis: DistributionAnalysis): Promise<void> {
    const { doc, settings } = job, { sceneId, round } = analysis, { campaignId, ownerId: userId } = doc
    const own = settings.structurer.instructions
    const start = Date.now()
    let sent = false, people = 0
    const finish = (set: Partial<DistributionAnalysis>, row: Partial<AnalysisResult> = {}) =>
        markAnalysis(job, analysis, set, { sceneId, round, failure: set.failure ?? null, reused: set.reused ?? false, people, missing: 0, changes: 0, ms: Date.now() - start, ...row })
    const read = (session: ClientSession) =>
        loadDistribution(campaignId, doc._id, session).then(async (state) => {
            const board = state && (await loadBoard(state, sceneId, session))
            const placement = board && (await placementOf(state, board, own, session))
            return placement && { state: state!, board: board!, placement }
        })
    try {
        if (analysis.model !== modelOf(settings)) throw new StageError("unavailable", true)
        const before = await ownerTransaction(campaignId, userId, (_viewer, session) => read(session))
        if (!before) return await finish({ state: "done", failure: null, key: null, reused: false })
        const { placement } = before
        people = placement.people.size
        const changed = !!analysis.quote && analysis.quote !== placement.quote
        // O servidor caiu depois de enviar: sem resposta guardada, ela pode ter sido cobrada.
        if (analysis.state === "sent" && (changed || !(await paidFor(campaignId, placement)))) return await finish({ state: "failed", failure: "interrupted" })
        // O mestre confirmou o custo de outro pedido: este só sai com nova confirmação.
        if (changed) throw new PlacementError("estimate")
        const output = await payStage(
            {
                campaignId,
                ownerId: userId,
                settings,
                signal: job.signal,
                origin: PLACEMENT_ORIGIN,
                keyOf: (_stage, hash) => `place:${doc._id}:${round}:${sceneId}:${hash}:${job.claim}`,
                owns: async () => !!(await distributions().findOne({ ...mine(job), analyses: { $elemMatch: { sceneId, round } } }, { projection: { _id: 1 } })),
                sending: async () => {
                    await markAnalysis(job, analysis, { state: "sent", people })
                    sent = true
                },
                settled: async () => undefined,
            },
            stageOf(placement),
            answerOf(placement),
            placement.request,
        )
        const { changes, missing } = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
            // O mestre pode ter parado enquanto a IA respondia: a resposta fica guardada, mas não mexe na cena.
            if (!(await distributions().findOne({ ...mine(job), analyses: { $elemMatch: { sceneId, round } } }, { session, projection: { _id: 1 } }))) throw new LostLease()
            const now = await read(session)
            if (now?.placement.quote !== placement.quote) throw new PlacementError("changed")
            const { state, board } = now
            const records: OccurrenceRecord[] = [...now.placement.read(output)].map(([key, proposal]) => ({ ...recordOf(state, key), proposal }))
            for (const record of records) state.records.set(record.key, record)
            const plan = planScene(state, board, { direct: true, newId: newTokenId })
            await writeTokens({ campaignId, userId }, board, plan.changes, session)
            const last = new Map([...records, ...plan.records].map((record) => [record.key, record]))
            await saveRecords(state, [...last.values()], session)
            return { changes: plan.changes.length, missing: [...now.placement.people.values()].filter((group) => !records.some((record) => record.key === group[0]!.key)).length }
        })
        if (changes) await announceScene({ campaignId, userId }, sceneId, "posicionar-com-ia", { tokens: changes })
        await finish({ state: "done", failure: null, key: placement.key, reused: !sent }, { missing, changes })
    } catch (error) {
        if (error instanceof LostLease || job.signal.aborted) throw error
        const failure = analysisFailure(error)
        logger.warn({ module: "campaign-distribution", campaignId, code: failure, ...(failure === "internal" ? { reason: (error as Error)?.name } : {}) }, "Posicionamento com IA falhou.")
        await finish({ state: "failed", failure })
    }
}
export const pendingAnalysis = (doc: Pick<DistributionDoc, "analyses">) => doc.analyses.find((row) => isAnalysing(row.state))

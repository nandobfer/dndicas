import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { logger } from "@/lib/logger"
import { gridToWorld, type Point } from "../../../maps/geometry"
import { isAnalysing, type AnalysisFailure } from "../../../cast/distribution/constants"
import { shareTokens } from "../../../cast/distribution/resolve"
import { placementOutput, type PlacementOutput } from "../../../cast/distribution/schema"
import type { Occurrence, OccurrenceRecord, Proposal } from "../../../cast/distribution/types"
import { distributions, type DistributionAnalysis, type DistributionDoc } from "../../../models/cast-distribution"
import { sessionBlocks } from "../../../models/session-prep"
import { structureStages } from "../../../models/structure"
import type { PrepContent } from "../../../session-prep/schema"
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
/** Casas do desenho. Acima disso o mapa não cabe num pedido. */
const DRAWING = 12_000
export const modelOf = ({ structurer }: CampaignStructurerSettings) => (structurer.provider && structurer.model ? `${structurer.provider}/${structurer.model}` : null)

/** Parada que só existe aqui: nenhuma delas se resolve repetindo o pedido. */
export class PlacementError extends Error {
    constructor(readonly code: Extract<AnalysisFailure, "size" | "changed">) {
        super(code)
    }
}

const SKIP = new Set(["kind", "ref", "id", "sceneId", "source", "type"])
/** Os textos de um trecho, sem ids nem endereços. */
function textsOf(value: unknown): string[] {
    if (typeof value === "string") return value.trim() ? [value.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim()] : []
    if (Array.isArray(value)) return value.flatMap(textsOf)
    return value && typeof value === "object" ? Object.entries(value).flatMap(([key, item]) => (SKIP.has(key) ? [] : textsOf(item))) : []
}
const scriptText = (content: PrepContent) => textsOf(content).join(" — ")

export interface Placement {
    request: StageRequest
    /** Impressão do pedido: outra, a cena mudou. */
    key: string
    /** Código de cada token e as ocorrências que ele atende. */
    people: Map<string, Occurrence[]>
}
/** Nulo: ninguém para posicionar. `expected`: conta também quem ainda vai ganhar ficha, só para estimar. */
export async function placementOf(state: Distribution, board: SceneBoard, own: string, session: ClientSession, expected = false): Promise<Placement | null> {
    const { scene, tokens, ground } = board, { survey, plan } = ground
    if (scene.blocked === "playing" || scene.blocked === "played" || !survey) return null
    const now = new Map(planScene(state, board, { direct: true, newId: newTokenId }).outcomes.map((row) => [row.key, row]))
    const groups = shareTokens(state.occurrences).filter(
        (group) => group[0]!.sceneId === scene.sceneId && group.some(({ key }) => ["placed", "review", ...(expected ? ["waiting-sheet"] : [])].includes(now.get(key)!.situation) || ["cited", "away"].includes(now.get(key)!.reason ?? "")) && !group.some(({ key }) => now.get(key)!.reason === "conflict"),
    )
    if (!groups.length) return null
    const rows = survey.drawing()
    if (rows.length * (rows[0]?.length ?? 0) > DRAWING) throw new PlacementError("size")

    const used = new Set(groups.flatMap((group) => group.map((row) => row.placeId)))
    const places = state.places.filter((node) => used.has(node.id))
    const blocks = await sessionBlocks().find({ campaignId: state.campaignId, sceneId: { $in: places.map((node) => node.id) }, removed: { $ne: true } }, { session }).sort({ order: 1, _id: 1 }).toArray()
    const cell = (p: Point) => {
        const { column, row } = survey.cellOf(p)
        return `coluna ${column}, linha ${row}`
    }
    const area = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => `${cell(gridToWorld(plan!.grid, { x: x + 0.5, y: y + 0.5 }))} até ${cell(gridToWorld(plan!.grid, { x: x + w - 0.5, y: y + h - 0.5 }))}`
    const marked = state.encounters.filter((row) => row.sceneId === scene.sceneId && row.mapKey === scene.mapKey).flatMap((row) => row.areas)
    const landmarks = [
        ...(plan?.layout.rooms ?? []).map((room) => `Sala "${room.name}": ${area(room)}`),
        ...(plan?.layout.features ?? []).map((row) => `${row.kind === "object" ? "Objeto" : row.kind === "water" ? "Água" : "Elemento"} "${row.name}": ${area(row)}`),
        ...(plan?.layout.openings ?? []).map((row) => `${row.kind === "entry" ? "Entrada" : "Passagem"}: ${cell(gridToWorld(plan!.grid, row.axis === "x" ? { x: row.x + row.width / 2, y: row.y } : { x: row.x, y: row.y + row.width / 2 }))}`),
        ...marked.map((row) => `Área marcada "${row.name || row.kind}" (${row.kind}): ${cell(row.at)} até ${cell({ x: row.at.x + row.width, y: row.at.y + row.height })}`),
    ]
    // O que nós mesmos pusemos não é ponto fixo: repetir a análise sem outra mudança reaproveita a resposta.
    const ours = new Set(groups.flatMap((group) => group.flatMap(({ key }) => now.get(key)!.tokenId ?? [])))
    const fixed = tokens.flatMap(({ id, value }) => (value && !ours.has(id) && value.kind !== "pseudo" ? [`"${value.name}": ${cell(value.position)}, ocupa ${Math.ceil(sideIn(scene.grid)(value))}`] : [])).sort()
    const people = new Map<string, Occurrence[]>()
    const list = groups.map((group, i): PersonRow => {
        const code = `P${i + 1}`, lead = group[0]!
        people.set(code, group)
        return {
            code,
            name: lead.name,
            side: lead.side,
            places: places.flatMap((node, n) => (group.some((row) => row.placeId === node.id) ? [n + 1] : [])),
            rules: [lead.encounterId && "participa do encontro", lead.waveId && "chega depois, como reforço", lead.mark && `posição marcada pelo mestre: ${cell(lead.mark.position)}`, lead.encounterId && lead.hidden && "começa escondido", recordOf(state, lead.key).decision === "in" && "o mestre confirmou que ele está na cena"].filter((row): row is string => !!row),
        }
    })
    const { grid } = scene
    const prompt = placementPrompt({
        places: places.map((node) => ({ title: node.title, summary: textsOf(node.summary).join(" "), script: blocks.filter((row) => row.sceneId === node.id).map((row) => scriptText(row.content)) })),
        map: `${rows[0]?.length ?? 0} colunas por ${rows.length} linhas; cada casa vale ${grid.distance} ${grid.unit}. "." livre, "~" evitar, "#" parede ou obstáculo.${survey.planned ? "" : " Sem planta: as paredes e os objetos da imagem podem não estar no desenho."}`,
        rows,
        landmarks,
        fixed,
        people: list,
    })
    const request = { instructions: placementInstructions(own), prompt }
    // O id do mapa também conta: outra imagem com o mesmo desenho pede outra análise.
    return { request, key: sha256(scene.mapKey, "\0", prompt), people }
}

/** Resposta deste pedido que já foi paga. */
const paidFor = async (campaignId: string, request: StageRequest) => {
    const row = await structureStages().findOne({ _id: stageId(campaignId, STAGE, request) }, { projection: { output: 1 } })
    return !!row && placementOutput.safeParse(row.output).success
}
const PERSON = 110
export async function estimatePlacement(campaignId: string, settings: CampaignStructurerSettings, { request, people }: Placement) {
    if (await paidFor(campaignId, request)) return { reused: true, usd: 0 }
    const [usd = null] = await priceOf(settings, [[{ input: Math.ceil((request.instructions.length + request.prompt.length) / CHARS_PER_TOKEN), output: 60 + people.size * PERSON }]])
    return { reused: false, usd }
}

/** O que a IA disse, já como proposta. Código desconhecido ou repetido não conta. */
export function proposalsFrom({ people }: PlacementOutput, { people: known, key }: Placement, sceneId: string, { ground }: Pick<SceneBoard, "ground">): Map<string, Proposal> {
    const out = new Map<string, Proposal>()
    for (const { code, presence, cell, hidden, reason, sure } of people)
        for (const { key: occurrence } of known.get(code) ?? []) {
            if (out.has(occurrence)) continue
            out.set(occurrence, { id: key, sceneId, presence, position: cell && (presence === "here" || presence === "later") ? (ground.survey?.pointAt(cell[0], cell[1]) ?? null) : null, hidden, reason, sure })
        }
    return out
}

export interface AnalysisJob {
    doc: DistributionDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
const mine = ({ doc, claim }: AnalysisJob) => ({ _id: doc._id, claim, busy: true })
export async function markAnalysis(job: AnalysisJob, sceneId: string, set: Partial<DistributionAnalysis>) {
    const fields = Object.fromEntries(Object.entries(set).map(([name, value]) => [`analyses.$.${name}`, value]))
    const saved = await distributions().updateOne({ ...mine(job), "analyses.sceneId": sceneId }, { $set: { ...fields, "analyses.$.at": Date.now() } })
    if (!saved.matchedCount) throw new LostLease()
}
const FAILURES: Partial<Record<StructureFailure, AnalysisFailure>> = { timeout: "timeout", provider: "provider", invalid: "invalid", unavailable: "unavailable", access: "access", interrupted: "interrupted" }
const analysisFailure = (error: unknown): AnalysisFailure => (error instanceof PlacementError ? error.code : ((error instanceof StageError && FAILURES[error.code]) || "internal"))

export interface AnalysisResult {
    failure: AnalysisFailure | null
    reused: boolean
    people: number
    changes: number
}
/** Uma análise nunca se repete sozinha: qualquer falha depois do envio pode ter sido cobrada, e só o mestre decide pagar de novo. */
export async function analyseScene(job: AnalysisJob, analysis: DistributionAnalysis): Promise<AnalysisResult> {
    const { doc, settings } = job, { sceneId } = analysis, { campaignId, ownerId: userId } = doc
    const own = settings.structurer.instructions
    let sent = false
    const read = (session: ClientSession) =>
        loadDistribution(campaignId, doc._id, session).then(async (state) => {
            const board = state && (await loadBoard(state, sceneId, session))
            const placement = board && (await placementOf(state, board, own, session))
            return placement && { state: state!, board: board!, placement }
        })
    try {
        if (analysis.model !== modelOf(settings)) throw new StageError("unavailable", true)
        const before = await ownerTransaction(campaignId, userId, (_viewer, session) => read(session))
        if (!before) {
            await markAnalysis(job, sceneId, { state: "done", failure: null, key: null, reused: false })
            return { failure: null, reused: false, people: 0, changes: 0 }
        }
        const { placement } = before
        // O servidor caiu depois de enviar: sem resposta guardada, ela pode ter sido cobrada.
        if (analysis.state === "sent" && !(await paidFor(campaignId, placement.request))) {
            await markAnalysis(job, sceneId, { state: "failed", failure: "interrupted" })
            return { failure: "interrupted", reused: false, people: placement.people.size, changes: 0 }
        }
        const output = await payStage(
            {
                campaignId,
                ownerId: userId,
                settings,
                signal: job.signal,
                origin: PLACEMENT_ORIGIN,
                keyOf: (_stage, hash) => `place:${doc._id}:${analysis.round}:${sceneId}:${hash}:${job.claim}`,
                owns: async () => !!(await distributions().findOne({ ...mine(job), analyses: { $elemMatch: { sceneId, round: analysis.round } } }, { projection: { _id: 1 } })),
                sending: async () => {
                    await markAnalysis(job, sceneId, { state: "sent" })
                    sent = true
                },
                settled: async () => undefined,
            },
            STAGE,
            placementOutput,
            placement.request,
        )
        const changes = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
            // O mestre pode ter parado enquanto a IA respondia: a resposta fica guardada, mas não mexe na cena.
            if (!(await distributions().findOne({ ...mine(job), analyses: { $elemMatch: { sceneId, round: analysis.round } } }, { session, projection: { _id: 1 } }))) throw new LostLease()
            const now = await read(session)
            if (now?.placement.key !== placement.key) throw new PlacementError("changed")
            const { state, board } = now
            const records: OccurrenceRecord[] = [...proposalsFrom(output, now.placement, sceneId, board)].map(([key, proposal]) => ({ ...recordOf(state, key), proposal }))
            for (const record of records) state.records.set(record.key, record)
            const plan = planScene(state, board, { direct: true, newId: newTokenId })
            await writeTokens({ campaignId, userId }, board, plan.changes, session)
            const last = new Map([...records, ...plan.records].map((record) => [record.key, record]))
            await saveRecords(state, [...last.values()], session)
            return plan.changes.length
        })
        if (changes) await announceScene({ campaignId, userId }, sceneId, "posicionar-com-ia", { tokens: changes })
        await markAnalysis(job, sceneId, { state: "done", failure: null, key: placement.key, reused: !sent })
        return { failure: null, reused: !sent, people: placement.people.size, changes }
    } catch (error) {
        if (error instanceof LostLease || job.signal.aborted) throw error
        const failure = analysisFailure(error)
        logger.warn({ module: "campaign-distribution", campaignId, code: failure, ...(failure === "internal" ? { reason: (error as Error)?.name } : {}) }, "Posicionamento com IA falhou.")
        await markAnalysis(job, sceneId, { state: "failed", failure })
        return { failure, reused: false, people: 0, changes: 0 }
    }
}
export const pendingAnalysis = (doc: Pick<DistributionDoc, "analyses">) => doc.analyses.find((row) => isAnalysing(row.state))

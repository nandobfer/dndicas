import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { withBasePath } from "@/lib/base-path"
import { dbConnect } from "@/lib/db"
import { ANALYSIS_FAILURES } from "../../../cast/distribution/constants"
import type { AnalysisDto, DistributionDto, DistributionSceneDto, OccurrenceDto, PlacementEstimateDto } from "../../../cast/distribution/dto"
import { outcomesWithoutScene } from "../../../cast/distribution/reconcile"
import type { Outcome } from "../../../cast/distribution/types"
import { distributions, type DistributionAnalysis } from "../../../models/cast-distribution"
import { Npcs } from "../../../models/preparation"
import { missing } from "../../access"
import type { Master } from "../../materials/access"
import { paidRows } from "../../structure/costs"
import { syncCast } from "../sync"
import { estimatePlacement, modelOf, PLACEMENT_ORIGIN, PlacementError, placementOf, type Placement } from "./ai"
import { newTokenId } from "./apply"
import { loadBoard, loadDistribution, planScene, recordOf, sideIn, type Distribution, type SceneBoard } from "./load"

/** Leitura da aba "Nas cenas" (DND-157), montada campo a campo. Só lê: abrir a tela não grava tokens nem chama a IA. */

/** Campanha arquivada também se lê; o acesso já foi conferido na rota. */
async function reading<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    await dbConnect()
    return mongoose.connection.transaction((session) => fn(session))
}
/** Mapa grande demais não impede a leitura: só a análise dele. */
const placementIn = (state: Distribution, board: SceneBoard, own: string, session: ClientSession, expected = false): Promise<Placement | null> =>
    placementOf(state, board, own, session, expected).catch((error: unknown) => {
        if (error instanceof PlacementError) return null
        throw error
    })

export async function readDistribution(master: Master, sessionId: string): Promise<DistributionDto> {
    const { campaignId, status } = master
    // Quem acabou de entrar no roteiro precisa estar gravado: a chave dele não pode mudar entre a tela e o pedido.
    await syncCast(master, sessionId)
    const { settings } = await loadCampaignStructurer()
    const [ai, doc, last, paid] = await Promise.all([
        structurerAvailability(settings),
        distributions().findOne({ _id: sessionId, campaignId }),
        distributions().findOne({ campaignId, wantsAi: { $exists: true } }, { sort: { "wantsAi.at": -1 }, projection: { wantsAi: 1 } }),
        // O consumo é informação à parte: sem ele, a tela abre do mesmo jeito.
        paidRows(PLACEMENT_ORIGIN, campaignId).catch(() => []),
    ])
    const analysisDto = (row: DistributionAnalysis, key: string | undefined): AnalysisDto => {
        const spent = paid.filter(({ _id }) => _id.owner === sessionId && _id.round === String(row.round) && _id.stage === row.sceneId)
        return {
            state: row.state,
            failure: row.failure && ANALYSIS_FAILURES[row.failure],
            stale: row.state === "done" && !!row.key && row.key !== key,
            reused: row.reused,
            usd: spent.length && spent.every((item) => !item.unknown) ? spent.reduce((sum, item) => sum + item.usd, 0) : null,
        }
    }
    const { state, scenes, outcomes, tokens } = await reading(async (session) => {
        const state = await loadDistribution(campaignId, sessionId, session)
        if (!state) throw missing()
        const used = new Set(state.occurrences.flatMap((row) => row.sceneId ?? []))
        const outcomes = new Map<string, Outcome>(outcomesWithoutScene(state.occurrences, state.records).map((row) => [row.key, row]))
        const scenes: DistributionSceneDto[] = []
        const tokens = new Map<string, OccurrenceDto["token"]>()
        for (const [id, scene] of state.scenes) {
            if (!used.has(id)) continue
            const board = (await loadBoard(state, id, session))!
            const side = sideIn(scene.grid)
            const shown = new Set<string>()
            for (const row of planScene(state, board, { newId: newTokenId }).outcomes) {
                const token = board.tokens.find((item) => item.id === row.tokenId)
                // O que ainda não foi gravado não está em cena: a tela mostra o que há, e não o que se faria.
                outcomes.set(row.key, row.tokenId && !token ? { ...row, tokenId: null, situation: "review", reason: null } : row)
                if (!token?.value) continue
                shown.add(token.id)
                tokens.set(row.key, { id: token.id, position: token.value.position, side: side(token.value), hidden: token.value.hidden, live: token.live })
            }
            const placement = await placementIn(state, board, settings.structurer.instructions, session)
            const analysis = doc?.analyses.find((row) => row.sceneId === id)
            scenes.push({
                id,
                name: scene.name,
                image: withBasePath(`/api/campaigns/${campaignId}/maps/${scene.mapId}/versions/${scene.versionId}/image`),
                width: scene.width,
                height: scene.height,
                grid: scene.grid,
                live: scene.live,
                blocked: scene.blocked,
                planned: !!board.ground.survey?.planned,
                others: board.tokens.flatMap(({ id: token, value }) => (value && !shown.has(token) && value.kind !== "pseudo" ? [{ id: token, name: value.name, position: value.position, side: side(value) }] : [])),
                eligible: placement?.people.size ?? 0,
                analysis: analysis ? analysisDto(analysis, placement?.key) : null,
            })
        }
        return { state, scenes, outcomes, tokens }
    })
    const images = new Map(
        (await Npcs.find({ campaignId, _id: { $in: state.occurrences.flatMap((row) => row.npcId ?? []) } }).select({ "statBlock.image": 1 }).lean()).map((row) => [String(row._id), (row.statBlock as { image?: string } | undefined)?.image || null]),
    )
    return {
        campaignId,
        sessionId,
        canEdit: status === "active",
        busy: doc?.busy ?? false,
        failed: doc?.failed ?? false,
        ai: { available: ai.available, reason: ai.available ? null : ANALYSIS_FAILURES.unavailable, model: modelOf(settings), wanted: last?.wantsAi?.on ?? false },
        places: state.places.map(({ id, title, sceneId }) => ({ id, title, sceneId })),
        scenes,
        occurrences: state.occurrences.map((row): OccurrenceDto => {
            const { decision, proposal } = recordOf(state, row.key)
            const outcome = outcomes.get(row.key)
            return {
                key: row.key,
                castId: row.castId,
                name: row.name,
                npcId: row.npcId,
                image: (row.npcId && images.get(row.npcId)) || null,
                placeId: row.placeId,
                sceneId: row.sceneId,
                situation: outcome?.situation ?? "review",
                reason: outcome?.reason ?? null,
                notes: outcome?.notes ?? [],
                decision,
                encounter: !!row.encounterId,
                pinned: !!row.mark,
                proposal: proposal && proposal.sceneId === row.sceneId ? { presence: proposal.presence, reason: proposal.reason, sure: proposal.sure } : null,
                token: tokens.get(row.key) ?? null,
            }
        }),
    }
}

/** `sceneIds` nulo: o que a autorização dada no preparo vai analisar, contando quem ainda vai ganhar ficha. */
export async function estimateScenes(master: Master, sessionId: string, sceneIds: readonly string[] | null): Promise<PlacementEstimateDto> {
    const { campaignId } = master
    await syncCast(master, sessionId)
    const { settings } = await loadCampaignStructurer()
    const found = await reading(async (session) => {
        const state = await loadDistribution(campaignId, sessionId, session)
        if (!state) throw missing()
        const out: { sceneId: string; name: string; placement: Placement }[] = []
        for (const [sceneId, scene] of state.scenes) {
            if (sceneIds ? !sceneIds.includes(sceneId) : scene.blocked) continue
            const board = await loadBoard(state, sceneId, session)
            const placement = board && (await placementIn(state, board, settings.structurer.instructions, session, !sceneIds))
            if (placement) out.push({ sceneId, name: scene.name, placement })
        }
        return out
    })
    const scenes = await Promise.all(found.map(async ({ sceneId, name, placement }) => ({ sceneId, name, people: placement.people.size, ...(await estimatePlacement(campaignId, settings, placement)) })))
    return { model: modelOf(settings), scenes, usd: scenes.some((row) => row.usd === null) ? null : scenes.reduce((sum, row) => sum + row.usd!, 0) }
}

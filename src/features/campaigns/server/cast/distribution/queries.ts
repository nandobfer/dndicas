import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { withBasePath } from "@/lib/base-path"
import { dbConnect } from "@/lib/db"
import { ANALYSIS_FAILURES } from "../../../cast/distribution/constants"
import type { AnalysisDto, DistributionDto, DistributionSceneDto, OccurrenceDto, PlacementEstimateDto } from "../../../cast/distribution/dto"
import { isCurrent, leftBehind, outcomesWithoutScene, pinnedTokens } from "../../../cast/distribution/reconcile"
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
    const analysisDto = (row: DistributionAnalysis, placement: Placement | null): AnalysisDto => {
        const stale = row.state === "done" && !!row.key && row.key !== placement?.key
        const spent = paid.filter(({ _id }) => _id.owner === sessionId && _id.round === String(row.round) && _id.stage === row.sceneId)
        return {
            state: row.state,
            failure: row.failure && ANALYSIS_FAILURES[row.failure],
            stale,
            reused: row.reused,
            missing: row.state === "done" && !stale && placement?.partial ? placement.people.size : 0,
            usd: spent.length && spent.every((item) => !item.unknown) ? spent.reduce((sum, item) => sum + item.usd, 0) : null,
        }
    }
    // Com uma passada a caminho, o que ela mesma vai tirar do mapa antigo ainda não é conflito.
    const behindOf = (state: Distribution, key: string) => {
        const record = recordOf(state, key)
        return leftBehind(record, state.occurrences).filter((item) => !doc?.busy || record.left.includes(item) || state.scenes.get(item.sceneId)?.blocked)
    }
    const { state, scenes, outcomes, tokens, bases, stayed, pinned } = await reading(async (session) => {
        const state = await loadDistribution(campaignId, sessionId, session)
        if (!state) throw missing()
        const used = new Set(state.occurrences.flatMap((row) => row.sceneId ?? []))
        const outcomes = new Map<string, Outcome>(outcomesWithoutScene(state.occurrences, state.records).map((row) => [row.key, row]))
        // O mapa anterior continua à mão enquanto houver nele um token que ficou para trás.
        const behind = new Set(state.occurrences.flatMap((row) => behindOf(state, row.key).map((item) => item.sceneId)))
        /** Linhas cujo token só muda de lugar pelo encontro. */
        const pinned = new Set<string>()
        const bases = new Map<string, string>()
        const stayed = new Map<string, boolean>()
        const scenes: DistributionSceneDto[] = []
        const tokens = new Map<string, OccurrenceDto["token"]>()
        for (const [id, scene] of state.scenes) {
            if (!used.has(id) && !behind.has(id)) continue
            const board = (await loadBoard(state, id, session))!
            bases.set(id, board.basis)
            for (const token of board.tokens) if (token.value) stayed.set(`${id}:${token.id}`, token.live)
            const side = sideIn(scene.grid)
            const shown = new Set<string>()
            const { outcomes: planned } = planScene(state, board, { newId: newTokenId })
            const pins = pinnedTokens(state.occurrences, planned)
            for (const row of planned) {
                const token = board.tokens.find((item) => item.id === row.tokenId)
                // O que ainda não foi gravado não está em cena: a tela mostra o que há, e não o que se faria.
                outcomes.set(row.key, row.tokenId && !token ? { ...row, tokenId: null, situation: "review", reason: null } : row)
                if (!token?.value) continue
                shown.add(token.id)
                if (pins.has(token.id)) pinned.add(row.key)
                tokens.set(row.key, { id: token.id, position: token.value.position, side: side(token.value), hidden: token.value.hidden, live: token.live })
            }
            const placement = await placementIn(state, board, settings.structurer.instructions, session)
            const last = doc?.analyses.find((row) => row.sceneId === id)
            const analysis = last ? analysisDto(last, placement) : null
            if (analysis?.missing) for (const row of [...placement!.people.values()].flat()) outcomes.get(row.key)?.notes.push("unread")
            scenes.push({
                id,
                name: scene.name,
                image: withBasePath(`/api/campaigns/${campaignId}/maps/${scene.mapId}/versions/${scene.versionId}/image`),
                thumbnail: withBasePath(`/api/campaigns/${campaignId}/maps/${scene.mapId}/versions/${scene.versionId}/thumbnail`),
                width: scene.width,
                height: scene.height,
                grid: scene.grid,
                live: scene.live,
                blocked: scene.blocked,
                planned: !!board.ground.survey?.planned,
                others: board.tokens.flatMap(({ id: token, value }) => (value && !shown.has(token) && value.kind !== "pseudo" ? [{ id: token, name: value.name, position: value.position, side: side(value) }] : [])),
                eligible: placement?.people.size ?? 0,
                analysis,
            })
        }
        return { state, scenes, outcomes, tokens, bases, stayed, pinned }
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
            const left = behindOf(state, row.key).flatMap(({ sceneId, tokenId }) => {
                const live = stayed.get(`${sceneId}:${tokenId}`)
                return live === undefined ? [] : [{ sceneId, live }]
            })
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
                notes: (outcome?.notes ?? []).filter((note) => note !== "left" || left.length),
                decision,
                encounter: !!row.encounterId,
                pinned: !!row.mark || pinned.has(row.key),
                left,
                proposal: proposal && row.sceneId && isCurrent(proposal, row.sceneId, bases.get(row.sceneId) ?? "") ? { presence: proposal.presence, reason: proposal.reason, sure: proposal.sure } : null,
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
    const scenes = await Promise.all(found.map(async ({ sceneId, name, placement }) => ({ sceneId, name, people: placement.people.size, quote: placement.quote, ...(await estimatePlacement(campaignId, settings, placement)) })))
    return { model: modelOf(settings), scenes, usd: scenes.some((row) => row.usd === null) ? null : scenes.reduce((sum, row) => sum + row.usd!, 0) }
}

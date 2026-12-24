import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { ANALYSIS_FAILURES, isAnalysing, REASONS } from "../../../cast/distribution/constants"
import type { OccurrenceEdit } from "../../../cast/distribution/schema"
import { footprint } from "../../../encounters/placement"
import { gridToWorld, worldToGrid } from "../../../maps/geometry"
import { distributions } from "../../../models/cast-distribution"
import type { Token } from "../../../tokens/schema"
import { missing } from "../../access"
import { ownerTransaction } from "../../journal/entries"
import type { Master } from "../../materials/access"
import { instance } from "../../materials/uploads"
import { auditCast, notifyCast } from "../realtime"
import { syncCast } from "../sync"
import { modelOf, PlacementError, placementOf } from "./ai"
import { announceScene, distributeScene, newTokenId, saveRecords, sceneGone, writeTokens } from "./apply"
import { loadBoard, loadDistribution, planScene, recordOf, type SceneBoard, type TableScene } from "./load"
import { queueAnalyses } from "./queue"
import { askDistribution } from "./request"
import { wakeDistributions } from "./wake"

/** O que o mestre pede na aba "Nas cenas" (DND-157). Tudo vai para o rascunho: publicar continua sendo um passo dele. */

const refuse = (message: string, code: string) => new DomainError(409, message, code)
/** Cena aberta na mesa aceita o pedido direto do mestre; partida em andamento e cena já jogada, nunca. */
function requireOpen({ blocked }: Pick<TableScene, "blocked">) {
    if (blocked === "playing" || blocked === "played") throw refuse(REASONS[blocked], "SCENE_LOCKED")
}

async function announce({ campaignId, userId }: Master, sessionId: string, action: string, details: Record<string, unknown> = {}) {
    await auditCast(userId, sessionId, { campaignId, action, ...details })
    await notifyCast(campaignId, userId)
}

/** "Distribuir elenco": a sessão inteira em segundo plano, ou uma cena na hora. */
export async function distribute(master: Master, sessionId: string, sceneId: string | null) {
    const { campaignId, userId } = master
    if (!sceneId) await askDistribution(campaignId, userId, sessionId)
    else {
        await syncCast(master, sessionId)
        const result = await distributeScene(master, sessionId, sceneId, { direct: true, before: async (state) => requireOpen(state.scenes.get(sceneId)!) })
        if (!result) throw sceneGone()
    }
    await announce(master, sessionId, "distribuir", { scenes: sceneId ? 1 : null })
}

const within = ({ scene }: SceneBoard, token: Token) => {
    const { grid, width, height } = scene, size = footprint(token, grid), at = worldToGrid(grid, token.position)
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([x, y]) => {
        const p = gridToWorld(grid, { x: at.x + (x! * size.width) / 2, y: at.y + (y! * size.height) / 2 })
        return p.x >= -0.5 && p.y >= -0.5 && p.x <= width + 0.5 && p.y <= height + 0.5
    })
}

/** Muda um participante numa cena, sem mexer nos outros. */
export async function editOccurrence(master: Master, sessionId: string, edit: OccurrenceEdit) {
    const { campaignId, userId } = master, { key } = edit
    await syncCast(master, sessionId)
    const sceneId = await ownerTransaction(campaignId, userId, async (_viewer, session: ClientSession) => {
        const state = await loadDistribution(campaignId, sessionId, session)
        const row = state?.occurrences.find((item) => item.key === key)
        if (!state || !row) throw missing()
        const record = recordOf(state, key)
        if (edit.type === "left") {
            const old = record.left.find((item) => item.sceneId === edit.sceneId), board = old && (await loadBoard(state, edit.sceneId, session))
            if (!old || !board) throw missing()
            const token = board.tokens.find((item) => item.id === old.tokenId)
            const drop = !edit.keep && !!token?.value
            if (drop) {
                requireOpen(board.scene)
                if (token.live) throw refuse("Este token já foi publicado. Mude-o pela mesa.", "TOKEN_LIVE")
                if (token.conflict) throw refuse(REASONS.conflict, "TOKEN_CONFLICT")
                await writeTokens(master, board, [{ id: token.id, before: token.value, after: null }], session)
            }
            await saveRecords(state, [{ ...record, left: record.left.filter((item) => item !== old) }], session)
            return drop ? edit.sceneId : null
        }
        const choice = edit.type === "in" || edit.type === "out" || edit.type === "auto"
        const board = row.sceneId ? await loadBoard(state, row.sceneId, session) : null
        if (!board) {
            if (!choice) throw missing()
            // Ainda sem mapa: a escolha fica guardada para quando ele chegar.
            await saveRecords(state, [{ ...record, decision: edit.type === "auto" ? null : edit.type }], session)
            return null
        }
        requireOpen(board.scene)
        const options = { direct: true, only: key, newId: newTokenId }
        const { outcomes } = planScene(state, board, options)
        const current = outcomes.find((item) => item.key === key)
        const token = board.tokens.find((item) => item.id === current?.tokenId)
        if (token?.live) throw refuse("Este token já foi publicado. Mude-o pela mesa.", "TOKEN_LIVE")
        if (token?.conflict) throw refuse(REASONS.conflict, "TOKEN_CONFLICT")
        if (choice) {
            state.records.set(key, { ...record, decision: edit.type === "auto" ? null : edit.type })
            // Tirar ou voltar ao automático vale até para o token que ele tinha ajustado; o que outra cena do roteiro usa fica como está.
            const inUse = token?.value ? edit.type === "in" : board.tokens.some((item) => item.value && outcomes.some((row) => row.tokenId === item.id))
            const plan = planScene(state, board, { ...options, renew: inUse ? undefined : new Set([key]) })
            await writeTokens(master, board, plan.changes, session)
            const records = new Map([[key, state.records.get(key)!], ...plan.records.map((item) => [item.key, item] as const)])
            await saveRecords(state, [...records.values()], session)
            return board.scene.sceneId
        }
        if (!token?.value) throw missing()
        if (edit.type === "hide" && row.encounterId) throw refuse("O encontro decide quando ele aparece. Mude pela tela do encontro.", "ENCOUNTER_RULE")
        if (edit.type === "move" && row.mark) throw refuse("A posição dele foi marcada no encontro. Mude por lá.", "ENCOUNTER_RULE")
        const after: Token = { ...token.value, ...(edit.type === "move" ? { position: edit.position } : edit.type === "hide" ? { hidden: edit.hidden } : {}) }
        if (!within(board, after)) throw new DomainError(400, "O token precisa ficar inteiro dentro do mapa.", "OUTSIDE_MAP")
        await writeTokens(master, board, [{ id: token.id, before: token.value, after }], session)
        return board.scene.sceneId
    })
    if (sceneId) await announceScene(master, sceneId, "ajustar", { edit: edit.type })
    await announce(master, sessionId, "ajustar-na-cena", { edit: edit.type })
}

/** Modelo que o mestre viu na tela: se quem administra o trocou, ele confere a estimativa de novo. */
async function requireModel(model: string): Promise<CampaignStructurerSettings> {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(503, ANALYSIS_FAILURES.unavailable, "AI_UNAVAILABLE")
    if (modelOf(settings) !== model) throw refuse("O modelo de IA mudou. Confira a estimativa e confirme de novo.", "MODEL_CHANGED")
    return settings
}

export async function analyse(master: Master, sessionId: string, scenes: readonly { id: string; quote: string }[], model: string) {
    const { campaignId, userId } = master
    const { structurer } = await requireModel(model)
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const state = await loadDistribution(campaignId, sessionId, session)
        for (const { id, quote } of scenes) {
            const scene = state?.scenes.get(id)
            if (!scene) throw sceneGone()
            requireOpen(scene)
            // O custo confirmado é o deste pedido. O worker confere de novo antes de enviar.
            const board = (await loadBoard(state!, id, session))!
            const placement = await placementOf(state!, board, structurer.instructions, session).catch((error: unknown) => {
                if (error instanceof PlacementError) return null
                throw error
            })
            if (placement?.quote !== quote) throw refuse(ANALYSIS_FAILURES.estimate, "ESTIMATE_CHANGED")
        }
    })
    // Primeiro o pedido, que cria o documento; a fila da IA o mantém aberto até responder.
    await askDistribution(campaignId, userId, sessionId)
    const queued = await queueAnalyses(sessionId, scenes.map(({ id, quote }) => ({ sceneId: id, quote })), model)
    if (queued) wakeDistributions()
    await announce(master, sessionId, "posicionar-com-ia", { scenes: queued })
}

/** Autoriza, ou não, uma análise por cena quando o elenco que está sendo preparado ficar pronto. */
export async function authoriseAuto(master: Master, sessionId: string, model: string | null) {
    const { campaignId, userId: ownerId } = master, now = Date.now()
    if (model) await requireModel(model)
    await distributions().updateOne(
        { _id: sessionId },
        { $set: { campaignId, ownerId, instance: instance(), auto: model ? { model, done: [] } : null, wantsAi: { on: !!model, at: now }, updatedAt: now }, $setOnInsert: { asked: 0, done: 0, busy: false, attempts: 0, next: 0, failed: false, analyses: [] } },
        { upsert: true },
    )
    await announce(master, sessionId, model ? "autorizar-ia" : "dispensar-ia")
}

/** Tira a posse de quem trabalha: uma resposta que ainda chegar fica guardada, mas não mexe na cena. */
export async function stopDistribution(master: Master, sessionId: string) {
    const { campaignId } = master
    const doc = await distributions().findOne({ _id: sessionId, campaignId, busy: true })
    if (!doc) return
    const analyses = doc.analyses.map((row) => (isAnalysing(row.state) ? { ...row, state: "failed" as const, failure: row.state === "sent" ? ("interrupted" as const) : ("stopped" as const), at: Date.now() } : row))
    // O pedido pode sair entre a leitura e a gravação: nesse caso, lê de novo para não dizer que nada foi cobrado.
    const saved = await distributions().updateOne({ _id: sessionId, busy: true, analyses: doc.analyses }, { $set: { busy: false, auto: null, analyses, updatedAt: Date.now() }, $unset: { claim: 1, until: 1 } })
    if (!saved.matchedCount) return stopDistribution(master, sessionId)
    await announce(master, sessionId, "parar-distribuição")
}

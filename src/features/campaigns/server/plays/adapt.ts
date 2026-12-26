import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { JournalEntries } from "../../models/journal"
import type { PlayDoc, PlayVersion } from "../../models/plays"
import { sessionRoutes } from "../../models/session-routes"
import { adaptBoard, adaptRoute, itemTypes, offeredTypes, undoRoute, type AdaptBoard, type AdaptInput, type AdaptItem } from "../../play/adapt"
import type { PlayAdaptInput, PlayUndoInput } from "../../play/adapt-schema"
import { PLAY_LIMITS as L } from "../../play/constants"
import { adviceIn, paceScenes, readPacing } from "../../play/pacing"
import type { PlayCommand } from "../../play/types"
import { cluesOf, scenePrint } from "../../session-routes/effective"
import { draftRoute, PLANNED, type Route, type RouteExtra } from "../../session-routes/types"
import { holdDestinations } from "../cast/distribution/hold"
import { requestDistribution } from "../cast/distribution/request"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { notifyPlan } from "../plan/realtime"
import { keepPlayed } from "../plan/versions"
import { planDocOf } from "../chapters/round"
import { announce } from "../session-prep/commands"
import { readScript, snapshotPrep } from "../session-prep/versions"
import { storeRoutes } from "../session-routes/access"
import { addExtras } from "../session-routes/choose"
import { loadRouteContext, type RouteContext } from "../session-routes/context"
import { campaignFailure, countAdaptation, firstOutcome, measureCampaign, measuring } from "../telemetry"
import { loadPlay, playClosed, routeIn, stateOf, usedScript, type UsedScript } from "./access"
import { partialClues } from "./clue-known"
import { applyToPlay, change } from "./commands"

/**
 * Adaptar o restante da partida (DND-178). Grava uma versão nova do que a partida usa, só com o caminho mudado: o que ainda não foi levado
 * da preparação continua de fora, e marcas, pistas encontradas, registros e linha do tempo não são tocados.
 */

const stale = () => new DomainError(409, "A partida ou o roteiro mudou depois desta sugestão. Refizemos a conta: confira e aplique de novo.", "ADAPT_STALE")
const refused = (message: string) => new DomainError(400, message, "ADAPT_REFUSED")
const tooMany = () => new DomainError(400, "Esta partida já mudou de roteiro vezes demais. Encerre-a e comece outra.", "PLAY_LIMIT")

interface Adapting {
    input: AdaptInput
    board: AdaptBoard
    script: UsedScript
    context: RouteContext
}
async function loadAdapting(play: PlayDoc, session?: ClientSession): Promise<Adapting> {
    if (play.status === "closed" || play.sessionId === null) throw playClosed()
    const { campaignId, sessionId } = play
    const script = await usedScript(play, session)
    const context = await loadRouteContext(campaignId, sessionId, session)
    const { doc, content } = context
    const sources = [...cluesOf(script.blocks).flatMap(({ content: { ways } }) => ways.map((way) => way.source)), ...[...doc.routes.essential.clues, ...doc.routes.extended.clues].map((row) => row.source)]
    const cited = [...new Set(sources.flatMap((source) => (source?.type === "entry" ? [source.id] : [])))]
    const alive = cited.length ? await JournalEntries.find({ campaignId, deletedAt: null, "draft.status": { $nin: ["dead", "missing"] }, _id: { $in: cited } }).select({ _id: 1 }).session(session ?? null).lean() : []
    const living = new Set(alive.map((row) => String(row._id)))
    const gone = new Set(cited.filter((id) => !living.has(id)))
    const state = stateOf(play, [])
    const route = script.route ?? PLANNED
    // A trava é da preparação de agora: a cópia da partida pode ser anterior a ela.
    const locked = new Set(context.script.blocks.flatMap((block) => (block.locked && !block.removed ? [block.id, ...(block.sceneId ? [block.sceneId] : [])] : [])))
    const partial = await partialClues(campaignId, cluesOf(script.blocks).map((clue) => clue.id), session)
    const last = (route.adapted && play.versions.findLast((version) => version.adapted && !version.undone)?.adapted) || null
    const input: AdaptInput = { script, route, drafts: doc.routes, added: doc.added, state, content, gone, locked, partial, last }
    const board = adaptBoard(input)
    // Tudo o que a sugestão levou em conta, menos o relógio: ele anda sozinho e venceria toda sugestão.
    const print = [
        play.versions.length, play.versions.at(-1)?.version, state.current.sceneId, Object.entries(state.scenes).map(([id, { mark }]) => [id, mark]), Object.entries(state.clues).map(([id, { found }]) => [id, found]),
        state.pace?.settingsRevision, doc.routes, doc.added, context.script.scenes.map((scene) => [scene.id, scenePrint(scene, context.script.blocks)]), content.nodes.map(({ id, parentId, requires }) => [id, parentId, requires]), [...gone].sort(), [...locked].sort(), board,
    ]
    return { input, script, context, board: { ...board, basis: createHash("sha256").update(JSON.stringify(print)).digest("hex") } }
}

export const readAdapt = async (master: Master, id: string): Promise<AdaptBoard> => (await loadAdapting(await loadPlay(master.campaignId, id))).board

/** As cenas novas do Estendido entram no plano, com o mesmo id, e na cópia que a partida usa, no lugar em que o plano as deixou. */
async function withExtras(viewer: JournalViewer, sessionId: string, { script, context }: Adapting, extras: readonly RouteExtra[], session: ClientSession): Promise<Pick<UsedScript, "scenes" | "blocks">> {
    if (!extras.length) return script
    const { campaignId } = viewer
    const { doc } = context
    const ids = new Set(extras.map((extra) => extra.id))
    const route = draftRoute(doc, "extended")
    // Só as escolhidas contam para o lugar: as outras continuam só na proposta.
    await addExtras(viewer, sessionId, context, { ...route, plan: { ...doc.routes.extended, extras: [...extras] } }, extras, session)
    // O caminho em uso na preparação não muda, e fora do Estendido ele continua sem elas.
    await storeRoutes(doc, { added: [...doc.added, ...ids] }, session)
    const now = await readScript(campaignId, sessionId, contentOf(await planDocOf(campaignId, session)), session)
    const scenes = [...script.scenes]
    now.scenes.forEach((scene, index) => {
        if (!ids.has(scene.id)) return
        const before = now.scenes.slice(0, index).findLast(({ id }) => scenes.some((row) => row.id === id))
        const { id, title, summary, involved, sceneId, imageId } = scene
        scenes.splice(before ? scenes.findIndex((row) => row.id === before.id) + 1 : 0, 0, { id, title, summary, involved, sceneId, imageId })
    })
    return { scenes, blocks: [...script.blocks, ...now.blocks.filter((block) => block.sceneId && ids.has(block.sceneId))] }
}

interface Remade {
    script: Pick<UsedScript, "scenes" | "blocks"> & { route: Route }
    version?: Pick<PlayVersion, "plan" | "adapted">
    /** O ajuste que deixa de valer. */
    undone?: string
    items: Pick<AdaptItem, "type">[]
    added: number
}
/** Troca o caminho da partida numa versão nova, se a conta que o mestre viu ainda for a de agora. */
async function remake(master: Master, id: string, operation: string, audit: Record<string, unknown>, basis: string, fn: (adapting: Adapting, viewer: JournalViewer, sessionId: string, session: ClientSession) => Promise<Remade>) {
    let made: { sessionId: string; items: Remade["items"]; added: number } | null = null
    const run = () =>
        change(master, id, operation, audit, async (play, viewer, session) => {
            // O Mongo pode repetir a transação: vale o que a última tentativa fez.
            made = null
            const { campaignId } = viewer
            if (play.status === "closed" || play.sessionId === null) throw playClosed()
            // Quem mexe no roteiro ou nos caminhos agora espera, ou faz esta transação recomeçar e reler.
            await holdDestinations(campaignId, session)
            await sessionRoutes().updateOne({ _id: play.sessionId, campaignId }, { $set: { updatedAt: Date.now() } }, { session })
            const adapting = await loadAdapting(play, session)
            if (adapting.board.basis !== basis) throw stale()
            const { script, version: extra, undone, items, added } = await fn(adapting, viewer, play.sessionId, session)
            if (play.versions.length >= L.versions) throw tooMany()
            const version = await snapshotPrep(campaignId, play.sessionId, "play", script, session)
            const { summary, plan } = play.versions.at(-1)!
            made = { sessionId: play.sessionId, items, added }
            const before = undone ? play.versions.map((row) => (row.adapted?.id === undone ? { ...row, undone: true as const } : row)) : play.versions
            return { versions: [...before, { summary, ...(plan === undefined ? {} : { plan }), ...extra, version, at: Date.now() }] }
        })
    const changed = await measureCampaign("pacing.adapt", run, {
        skip: (value) => !value,
        // A resposta de uma recusa pode se perder, e o mesmo pedido volta: conta uma vez.
        ignore: async (error) => campaignFailure(error) !== "error" && !(await firstOutcome("pace-adapt", master.campaignId, operation)),
    })
    return changed ? (made as { sessionId: string; items: Remade["items"]; added: number } | null) : null
}

export async function adaptPlay(master: Master, id: string, operation: string, { basis, ...asked }: PlayAdaptInput) {
    const done = await remake(master, id, operation, { action: "adaptar-restante", changes: asked.choices.length, clues: asked.clues.length }, basis, async (adapting, viewer, sessionId, session) => {
        const next = adaptRoute(adapting.input, adapting.board, asked)
        if ("problem" in next) throw refused(next.problem)
        const { route, extras, record } = next
        const { scenes, blocks } = await withExtras(viewer, sessionId, adapting, extras, session)
        return {
            script: { scenes, blocks, route },
            version: { ...(extras.length ? { plan: await keepPlayed(viewer, session) } : {}), adapted: { id: operation, ...record } },
            items: [...record.scenes, ...record.clues.map(() => ({ type: "clue" as const }))],
            added: extras.length,
        }
    })
    if (!done) return
    countAdaptation("applied", itemTypes(done.items))
    if (!done.added) return
    await announce(master, done.sessionId, "caminho-adaptar", { added: done.added })
    await notifyPlan(master.campaignId, master.userId)
    await requestDistribution(master.campaignId, master.userId, done.sessionId)
}

/** Desfaz o último ajuste, só no caminho: o que a mesa viveu e o que mudou depois continuam. A cena que entrou no plano da campanha fica nele. */
export async function undoAdapt(master: Master, id: string, operation: string, { basis, id: target }: PlayUndoInput) {
    const done = await remake(master, id, operation, { action: "desfazer-ajuste" }, basis, async ({ input, script }) => {
        const next = undoRoute(input)
        if (!next || next.undo.id !== target) throw stale()
        if (!next.route) throw refused(next.undo.problem ?? "Nada deste ajuste pode mais ser desfeito.")
        return { script: { scenes: script.scenes, blocks: script.blocks, route: next.route }, undone: target, items: next.undo.back, added: 0 }
    })
    if (done) countAdaptation("undone", itemTypes(done.items))
}

/** Dispensa um aviso do ritmo. Ignorar a sugestão de ajuste também conta o que ela oferecia. */
export async function dismissAlert(master: Master, id: string, operation: string, command: Extract<PlayCommand, { type: "pace-dismiss" }>, age: number) {
    const changed = await applyToPlay(master, id, operation, command, age)
    const advice = adviceIn(command.key)
    if (!changed || !advice || !measuring()) return
    try {
        const play = await loadPlay(master.campaignId, id)
        const { input, script, board } = await loadAdapting(play)
        const { pace, scenes } = input.state
        const now = Date.now()
        if (pace) countAdaptation("ignored", offeredTypes(board, readPacing({ pace, marks: scenes, scenes: paceScenes(script.scenes, script.blocks, routeIn(script)), endedAt: null }, now), advice))
    } catch {
        // A dispensa já valeu: perder a contagem não é motivo para recusá-la.
        logger.warn({ play: id }, "Sugestão ignorada sem contagem.")
    }
}

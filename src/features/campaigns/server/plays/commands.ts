import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CampaignModel } from "../../models"
import { JournalNotes } from "../../models/journal"
import { playNotes, plays, type PlayDoc, type PlayVersion } from "../../models/plays"
import { emptyClosing, type PlayClosing } from "../../play/closing"
import type { ClosingInput } from "../../play/closing-schema"
import { NOTE_KIND_LABELS, PLAY_LIMITS as L } from "../../play/constants"
import { carriedRoute, clueHomes, clueSettled, openScenes, strandedClues } from "../../play/adapt"
import { commandTime, openingPace, PACE_LIMITS, tracked } from "../../play/pacing"
import { applyPlay, emptyPlay, isFresh, sameScript } from "../../play/rules"
import type { PlayActivation } from "../../play/schema"
import type { PlayCommand, PlayPace } from "../../play/types"
import { closePlayTime } from "../arcs/calendar"
import { notifyArcs } from "../arcs/realtime"
import { queuePlayAnalysis } from "../analysis/worker"
import { planDocOf } from "../chapters/round"
import { factsChanged } from "../facts-changed"
import { ownerTransaction } from "../journal/entries"
import { loadViewer, noteVisibilityFilter, type JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { keepPlayed } from "../plan/versions"
import { blockMissing, requireSession } from "../session-prep/access"
import { ensurePrep, readScript, snapshotPrep } from "../session-prep/versions"
import { cluesOf } from "../../session-routes/effective"
import type { Route } from "../../session-routes/types"
import { loadRoutes, playRoute } from "../session-routes/access"
import { requireUsableRoute } from "../session-routes/context"
import { loadPlay, noteOf, playClosed, playConflict, playOpen, stateOf, usedScript } from "./access"
import { partialClues } from "./clue-known"
import { checkedSettings, endDifference, initialPace, paceOf } from "./pacing"
import { auditPlay, notifyPlay } from "./realtime"
import { openRecording, requireRecording } from "./recordings"
import { requirePlayable } from "../adventures/playable"
import { endGroupReadiness } from "../readiness"
import { notifyReadiness } from "../realtime"
import { Scenes } from "../../models/scenes"
import { objectId } from "../../scenes/schema"
import { activationMeter } from "../attempt-meter"
import { campaignFailure, countPaceEnd, countPaceRecovery, firstOutcome, measureCampaign } from "../telemetry"
import { holdPlan } from "../cast/distribution/hold"
import { activationCounted, runSceneCommand } from "../scenes"
import { measureRevised } from "../timing/outcome"

/**
 * Comandos da partida (DND-131). Nenhum muda o plano, o diário ou a gravação, e só `playOnTable` muda a cena da mesa. Cada um lembra a sua
 * operação: repetir o pedido devolve o estado de agora, sem aplicar de novo.
 */
export const remember = (operation: string) => ({ $push: { operations: { $each: [operation], $slice: -L.operations } }, $inc: { revision: 1 } })

type Edit = (play: PlayDoc, viewer: JournalViewer, session: ClientSession) => Promise<Partial<PlayDoc> | false>
async function changeIn(viewer: JournalViewer, id: string, operation: string, fn: Edit, session: ClientSession) {
    const play = await loadPlay(viewer.campaignId, id, session)
    if (play.operations.includes(operation)) return { viewer, changed: false, closed: false }
    const $set = await fn(play, viewer, session)
    if (!$set) return { viewer, changed: false, closed: false }
    await plays().updateOne({ _id: id, campaignId: viewer.campaignId }, { ...remember(operation), ...(Object.keys($set).length ? { $set } : {}) }, { session })
    return { viewer, changed: true, closed: ($set.status ?? play.status) === "closed" }
}
/** Muda a partida numa transação; `fn` devolve `false` quando não havia o que mudar. Devolve se algo mudou. */
export const change = async (master: Master, id: string, operation: string, audit: Record<string, unknown>, fn: Edit) =>
    announceChange(master, id, audit, await ownerTransaction(master.campaignId, master.userId, (viewer, session) => changeIn(viewer, id, operation, fn, session)))
async function announceChange(master: Master, id: string, audit: Record<string, unknown>, { viewer, changed, closed }: Awaited<ReturnType<typeof changeIn>>): Promise<boolean> {
    if (!changed) return false
    await auditPlay(master.userId, id, audit)
    await notifyPlay(viewer.campaignId, viewer.ownerId)
    await handOver(id)
    // Durante o jogo o mestre ainda está marcando: só a partida encerrada conta para a comparação com o plano.
    if (closed) {
        await factsChanged(viewer.campaignId, viewer.ownerId)
        void measureRevised(viewer.campaignId)
    }
    return true
}
/** Entrega à análise o que ficou pendente. Se falhar, a rotina de retomada repete: a pendência está gravada na partida. */
export const handOver = (id: string) => queuePlayAnalysis(id).catch(() => logger.warn({ play: id }, "Fila da análise pendente."))
/** Mudou o que a análise lê depois de ela existir: volta à fila, que só a marca como desatualizada. */
const reread = (play: Pick<PlayDoc, "status" | "analysisId">): Partial<PlayDoc> => (play.status === "closed" && play.analysisId ? { analyze: randomUUID() } : {})

/** Guarda o roteiro e o plano de agora como as versões que a partida usa. Sem nada escrito, não há versão do roteiro. `used`: o caminho da partida, que continua se o mestre o adaptou (DND-178). */
export async function keepScript(viewer: JournalViewer, sessionId: string, session: ClientSession, used?: Route) {
    const planDoc = await planDocOf(viewer.campaignId, session)
    const content = contentOf(planDoc)
    const node = requireSession(content, sessionId)
    const read = await readScript(viewer.campaignId, sessionId, content, session)
    const route = used?.adapted ? carriedRoute(used, read, (await loadRoutes(viewer.campaignId, sessionId, session))?.added ?? []) : await playRoute(viewer.campaignId, sessionId, content, session)
    const script = { ...read, ...(route ? { route } : {}) }
    const written = script.scenes.length > 0 || script.blocks.some((block) => !block.removed)
    return {
        node,
        chapter: content.nodes.find((row) => row.id === node.parentId)?.title ?? "",
        script,
        planDoc,
        save: async (): Promise<Pick<PlayVersion, "version" | "plan">> => {
            const plan = await keepPlayed(viewer, session)
            if (!written) return { version: null, plan }
            await ensurePrep(viewer.campaignId, viewer.ownerId, sessionId, session)
            return { version: await snapshotPrep(viewer.campaignId, sessionId, "play", script, session), plan }
        },
    }
}

export async function startPlay(master: Master, sessionId: string, operation: string): Promise<string> {
    const { viewer, id, created } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        requirePlayable(viewer)
        const { campaignId } = viewer
        const known = await plays().findOne({ campaignId, operations: operation }, { session, projection: { _id: 1 } })
        if (known) return { viewer, id: known._id, created: false }
        if (await plays().findOne({ campaignId, status: "open" }, { session, projection: { _id: 1 } })) throw playOpen()
        const { node, chapter, script, planDoc, save } = await keepScript(viewer, sessionId, session)
        // O roteiro pode ter mudado desde a escolha do caminho.
        if (script.route) await requireUsableRoute(campaignId, sessionId, session)
        const { suggested, auto } = await initialPace(campaignId, sessionId, planDoc, script, session)
        // Começar uma gravação também escreve na campanha: as duas coisas ao mesmo tempo se esperam, e o vínculo não se perde.
        await CampaignModel.updateOne({ _id: campaignId }, { $set: { updatedAt: new Date() } }, { session })
        const id = randomUUID()
        const now = Date.now()
        const { current, scenes, clues } = emptyPlay()
        await plays().insertOne(
            { _id: id, campaignId, sessionId, title: node.title, chapter, status: "open", versions: [{ ...(await save()), at: now, summary: node.summary }], current, scenes, clues, pace: openingPace(now, auto ? suggested : null), recordings: await openRecording(campaignId, session), operations: [operation], revision: 1, startedAt: now, endedAt: null, createdBy: viewer.userId },
            { session },
        )
        return { viewer, id, created: true }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? playOpen() : error
    })
    if (created) {
        await auditPlay(master.userId, id, { action: "comecar" })
        await notifyPlay(viewer.campaignId, viewer.ownerId)
    }
    return id
}

/** Encerra e deixa a partida pendente para a análise, que espera as transcrições. `closing`: o que o mestre preencheu ao encerrar. */
export async function endPlay(master: Master, id: string, operation: string, closing?: ClosingInput) {
    let unready = false
    let paced: { pace: PlayPace; endedAt: number } | null = null
    const changed = await change(master, id, operation, { action: "encerrar" }, async (play, viewer, session) => {
        // O Mongo pode repetir a transação: vale o que a última tentativa leu.
        paced = null
        if (play.status === "closed") return false
        // O fim fecha o último trecho da linha do tempo, que nunca passa dele.
        const pace = paceOf(play)!
        const endedAt = commandTime(pace, Date.now(), 0)
        if (pace.settings?.on) paced = { pace, endedAt }
        if (closing?.elapsed !== undefined) await closePlayTime(viewer.campaignId, id, operation, closing.elapsed, closing.elapsedVersion ?? null, session)
        unready = await endGroupReadiness(viewer.campaignId, session)
        return { status: "closed", endedAt, pace, analyze: randomUUID(), ...(closing ? { closing: await closingOf(viewer, play, closing, session) } : {}) }
    })
    if (unready) await notifyReadiness(master.campaignId)
    const ended = paced as { pace: PlayPace; endedAt: number } | null
    if (changed && ended) countPaceEnd(endDifference(ended.pace, ended.endedAt))
    if (closing?.elapsed !== undefined) await notifyArcs(master.campaignId, master.userId)
}

/** O que pode ser escolhido é conferido de novo ao gravar; o que deixou de existir sai da lista, sem impedir o resto. */
export async function closingOf(viewer: JournalViewer, { _id: playId, closing = emptyClosing() }: Pick<PlayDoc, "_id" | "closing">, input: ClosingInput, session: ClientSession): Promise<PlayClosing> {
    const notes = new Map((await playNotes().find({ campaignId: viewer.campaignId, playId, removedAt: null, _id: { $in: [...input.notes, ...input.without] } }, { session }).toArray()).map((note) => [note._id, note.kind]))
    const shared = input.shared.length ? (await JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: input.shared } }).select({ _id: 1 }).session(session).lean()).map((note) => String(note._id)) : []
    return {
        summary: input.summary,
        notes: input.notes.filter((id) => notes.get(id) === "note"),
        without: input.without.filter((id) => notes.get(id) === "fact"),
        shared: input.shared.filter((id) => shared.includes(id)),
        finished: input.finished,
        revision: closing.revision + 1,
        updatedAt: Date.now(),
    }
}

/** O roteiro de agora ao lado do que a partida usa. `same`: não há o que trocar. O caminho não entra: com a partida aberta, só o mestre o muda, ao adaptar o restante. */
export async function compareScript(play: PlayDoc, viewer: JournalViewer, session: ClientSession) {
    // Só a partida registrada depois fica fora do plano, e ela já nasce encerrada.
    if (play.status === "closed" || play.sessionId === null) throw playClosed()
    const used = await usedScript(play, session)
    const now = await keepScript(viewer, play.sessionId, session, used.route)
    const { summary } = play.versions.at(-1)!
    return { ...now, used, same: sameScript({ ...used, summary }, { ...now.script, summary: now.node.summary }) }
}
/** O que muda na partida para ela usar o roteiro de agora, na transação de quem chama. `false`: já usa. */
export async function adoptedScript(play: PlayDoc, viewer: JournalViewer, session: ClientSession): Promise<Partial<PlayDoc> | false> {
    const { node, script, used, save, same } = await compareScript(play, viewer, session)
    if (same) return false
    if (used.route?.adapted && script.route) {
        const before = { homes: clueHomes(used, used.route), open: openScenes(used, used.route, play) }
        const clues = cluesOf(script.blocks)
        const settled = clueSettled(play.clues, await partialClues(viewer.campaignId, clues.map((block) => block.id), session))
        const lost = new Set(strandedClues(before, { homes: clueHomes(script, script.route), open: openScenes(script, script.route, play) }, settled))
        const clue = clues.find((block) => lost.has(block.id))
        if (clue) throw new DomainError(409, `Você adaptou esta partida, e no roteiro de agora “${clue.content.title}” ficaria sem lugar nela. Dê à pista uma cena que ainda vai acontecer e tente de novo.`, "ADAPT_CLUE_LOST")
    }
    if (play.versions.length >= L.versions) throw new DomainError(400, "Esta partida já trocou de roteiro vezes demais. Encerre-a e comece outra.", "PLAY_LIMIT")
    const saved = await save()
    // Uma cena que saiu do roteiro não pode continuar em jogo.
    const gone = play.current.sceneId && !script.scenes.some((scene) => scene.id === play.current.sceneId)
    const now = Date.now()
    const pace = paceOf(play)!
    return { versions: [...play.versions, { ...saved, at: now, summary: node.summary }], ...(gone ? { current: { sceneId: null, revision: play.current.revision + 1 }, pace: tracked(pace, { sceneId: null }, now) } : {}) }
}
/** Passa a usar o roteiro como está agora. As marcas ficam, e a versão anterior também. */
export const adoptScript = (master: Master, id: string, operation: string) => change(master, id, operation, { action: "usar-roteiro-atual" }, adoptedScript)

export const linkRecording = (master: Master, id: string, recordingId: string, operation: string) =>
    change(master, id, operation, { action: "vincular-gravacao" }, async (play, viewer, session) => {
        await requireRecording(viewer.campaignId, recordingId, session)
        if (play.recordings.includes(recordingId)) return false
        if (play.recordings.length >= L.recordings) throw new DomainError(400, `Uma partida pode ter até ${L.recordings} gravações.`, "PLAY_LIMIT")
        return { recordings: [...play.recordings, recordingId], ...reread(play) }
    })
export const unlinkRecording = (master: Master, id: string, recordingId: string, operation: string) =>
    change(master, id, operation, { action: "desvincular-gravacao" }, async (play) => (play.recordings.includes(recordingId) ? { recordings: play.recordings.filter((row) => row !== recordingId), ...reread(play) } : false))

/** Cena em jogo, marca ou pista: o alvo precisa estar no roteiro que a partida usa. */
async function requireTarget(play: PlayDoc, command: PlayCommand, session: ClientSession) {
    const scene = "sceneId" in command ? command.sceneId : null
    const block = command.type === "clue" ? command.blockId : null
    if (!scene && !block) return
    const script = await usedScript(play, session)
    if (scene && !script.scenes.some((row) => row.id === scene)) throw new DomainError(404, "Esta cena não está no roteiro desta partida.", "NOT_FOUND")
    if (block && !script.blocks.some((row) => row.id === block && !row.removed && row.content.kind === "clue")) throw blockMissing()
}

const AUDIT = { current: "cena-em-jogo", scene: "marcar-cena", clue: "marcar-pista", "note-add": "registrar", "note-edit": "editar-registro", "note-remove": "excluir-registro", "pace-clock": "pausar-ritmo", "pace-set": "ajustar-ritmo", "pace-dismiss": "dispensar-aviso-do-ritmo" } as const

const auditOf = (command: PlayCommand) => ({ action: command.type === "pace-clock" && !command.paused ? "retomar-ritmo" : AUDIT[command.type], ...("kind" in command ? { kind: NOTE_KIND_LABELS[command.kind] } : {}) })
/** `age`: há quanto tempo, em ms, o mestre deu o comando. O que esperou a conexão voltar vale na hora em que foi dado. Devolve se algo mudou. */
export async function applyToPlay(master: Master, id: string, operation: string, command: PlayCommand, age = 0): Promise<boolean> {
    const waited = PACED.has(command.type) && age >= PACE_LIMITS.waited
    try {
        const changed = await change(master, id, operation, auditOf(command), editOf(id, command, age))
        if (changed && waited) countPaceRecovery("saved")
        return changed
    } catch (error) {
        // A falha técnica volta para a fila: ainda não é um desfecho. A recusa não fica na partida, e a resposta dela pode se perder: o reenvio não conta de novo.
        if (waited && campaignFailure(error) !== "error" && (await firstOutcome("pace", master.campaignId, operation))) countPaceRecovery("refused")
        throw error
    }
}
/** O que mexe no tempo da partida: troca de cena, pausa e ajuste. */
const PACED: ReadonlySet<PlayCommand["type"]> = new Set<PlayCommand["type"]>(["current", "scene", "pace-clock", "pace-set"])

/** A cena da mesa ligada agora a esta cena do roteiro. O vínculo é o do plano; a cópia da partida só vale para o que saiu dele. */
async function linkedScene(play: PlayDoc, sceneId: string, session?: ClientSession): Promise<string> {
    const [{ scenes }, plan] = await Promise.all([usedScript(play, session), planDocOf(play.campaignId, session)])
    const used = scenes.find((scene) => scene.id === sceneId)
    if (!used) throw new DomainError(404, "Esta cena não está no roteiro desta partida.", "NOT_FOUND")
    const link = (contentOf(plan).nodes.find((node) => node.id === sceneId) ?? used).sceneId
    if (!link || !objectId.safeParse(link).success) throw new DomainError(409, "Esta cena não tem mapa ligado. Ligue um mapa ou conduza sem trocar o da mesa.", "SCENE_UNLINKED")
    return link
}
const linkChanged = () => new DomainError(409, "O mapa ligado a esta cena mudou em outra janela. Confira o mapa de agora e tente de novo.", "SCENE_LINK_CHANGED")
/**
 * Põe a cena em jogo e leva o mapa dela para a mesa, na mesma transação: ou as duas coisas mudam, ou nenhuma (DND-159). O pedido diz qual
 * cena da mesa a tela mostrava, e em que revisão: se o vínculo, a cena ou a mesa mudaram, nada muda. A tentativa conta desde aqui, para que
 * uma recusa antes da transação também entre na medição.
 */
export async function playOnTable(master: Master, id: string, operation: string, command: Extract<PlayCommand, { type: "current" }>, activation: PlayActivation) {
    const repeated = (value: unknown) => value === "repeated"
    const done = await measureCampaign("scene.activate", () => activationMeter()(activateLinked(master, id, operation, command, activation), repeated), { skip: repeated, ignore: (error) => activationCounted(master.campaignId, operation, error) })
    if (done !== "repeated") await announceChange(master, id, auditOf(command), done)
}
async function activateLinked(master: Master, id: string, operation: string, command: Extract<PlayCommand, { type: "current" }>, { scene, tableVersion, tableSelection, confirmed, publication }: PlayActivation) {
    const { campaignId } = master
    const play = await loadPlay(campaignId, id)
    if (play.operations.includes(operation)) return "repeated"
    if (play.status === "closed") throw playClosed()
    if ((await linkedScene(play, command.sceneId!)) !== scene.id) throw linkChanged()
    if (!(await Scenes.exists({ _id: scene.id, campaignId }))) throw new DomainError(409, "O mapa ligado a esta cena foi excluído. Ligue outro mapa ou conduza sem trocar o da mesa.", "SCENE_LINK_LOST")
    let done: Awaited<ReturnType<typeof changeIn>> | undefined
    await runSceneCommand({
        campaignId,
        actor: master.userId,
        action: "activate",
        target: scene.id,
        revision: scene.revision,
        expected: String(tableVersion),
        selection: String(tableSelection),
        operation,
        confirmed,
        publication,
        measured: true,
        within: async (_, session) => {
            const viewer = await loadViewer(campaignId, master.userId, session)
            // O vínculo pode ter mudado entre a leitura e a transação, ou enquanto ela corre: a escrita no plano faz uma das duas recomeçar.
            await holdPlan(campaignId, session)
            if ((await linkedScene(await loadPlay(campaignId, id, session), command.sceneId!, session)) !== scene.id) throw linkChanged()
            done = await changeIn(viewer, id, operation, editOf(id, command), session)
        },
    })
    return done ?? "repeated"
}

const editOf =
    (id: string, command: PlayCommand, age = 0): Edit =>
    async (play, { campaignId }, session) => {
        const onNote = command.type === "note-add" || command.type === "note-edit" || command.type === "note-remove"
        // Depois de encerrada, o mestre ainda completa o que anotou; a condução, não.
        if (play.status === "closed" && !onNote) throw playClosed()
        const note = onNote ? await playNotes().findOne({ _id: command.id }, { session }) : null
        if (note && (note.campaignId !== campaignId || note.playId !== id)) throw playConflict()
        const state = stateOf(play, note && !note.removedAt ? [noteOf(note)] : [])
        if (command.type === "note-add" ? note : !isFresh(state, command)) throw playConflict()
        const now = Date.now()
        if (!onNote) {
            await requireTarget(play, command, session)
            const checked = command.type === "pace-set" ? { ...command, settings: checkedSettings(command.settings, play, await usedScript(play, session), now) } : command
            const next = applyPlay(state, checked, commandTime(state.pace, now, age))
            // Um aviso de um ajuste que já mudou, ou já dispensado: não há o que gravar.
            if (next === state) return false
            const { current, scenes, clues, pace } = next
            return { current, scenes, clues, ...(pace ? { pace } : {}) }
        }
        if (command.type === "note-add") {
            // A cena da anotação é só um lembrete de onde o grupo estava: se saiu do roteiro, o texto não se perde.
            const sceneId = await requireTarget(play, command, session).then(() => command.sceneId, () => null)
            if ((await playNotes().countDocuments({ campaignId, playId: id, removedAt: null }, { session })) >= L.notes) throw new DomainError(400, `Cada partida guarda até ${L.notes} registros.`, "PLAY_LIMIT")
            await playNotes().insertOne({ _id: command.id, campaignId, playId: id, kind: command.kind, text: command.text, sceneId, at: now, revision: 1, removedAt: null }, { session })
        } else {
            const $set = command.type === "note-edit" ? { kind: command.kind, text: command.text } : { removedAt: now }
            await playNotes().updateOne({ _id: command.id, campaignId, playId: id }, { $set, $inc: { revision: 1 } }, { session })
        }
        // Só o que a análise lê: os fatos, e as anotações que o mestre autorizou.
        const read = [note?.kind, "kind" in command ? command.kind : null].includes("fact") || play.closing?.notes.includes(command.id)
        return read ? reread(play) : {}
    }

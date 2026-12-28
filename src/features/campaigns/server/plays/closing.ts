import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { JournalNotes, type JournalNoteDoc } from "../../models/journal"
import { CampaignModel, MemberModel } from "../../models"
import { plays, type PlayDoc } from "../../models/plays"
import { analyses, stages } from "../../models/session-analysis"
import { ACTIVE_ANALYSIS } from "../../analysis/constants"
import { awaitsRequest, emptyClosing } from "../../play/closing"
import type { ClosingInput, ManualPlayInput } from "../../play/closing-schema"
import { PLAY_LIMITS as L } from "../../play/constants"
import type { ClosingDto } from "../../play/dto"
import { emptyPlay } from "../../play/rules"
import { planTree } from "../../plan/tree"
import { closePlayTime, playTime } from "../arcs/calendar"
import { notifyArcs } from "../arcs/realtime"
import { notifyAnalysis } from "../analysis/realtime"
import { analysisIdOf, materialOf } from "../analysis/source"
import { wakeAnalyses } from "../analysis/worker"
import { planDocOf } from "../chapters/round"
import { userLabels } from "../dto"
import { ownerTransaction } from "../journal/entries"
import { withoutJournalLinks } from "../journal/markdown"
import { loadViewer, noteVisibilityFilter } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { keepPlayed } from "../plan/versions"
import { loadNotes, loadPlay, playConflict, usedScript } from "./access"
import { change, closingOf, handOver, keepScript } from "./commands"
import { summaryDto } from "./queries"
import { auditPlay, notifyPlay } from "./realtime"
import { recordingsOf, requireRecording } from "./recordings"
import { requirePlayable } from "../adventures/playable"

/**
 * Encerramento da partida (DND-132): o que o mestre entrega à revisão, a sessão jogada sem o Escudo e a troca da sessão do plano.
 * Nada aqui muda o plano ou o diário: isso só acontece na revisão, item a item.
 */
const NOTES = 100
const excerpt = (text: string) => withoutJournalLinks(text).replace(/\s+/g, " ").trim().slice(0, 240)

export async function readClosing(master: Master, id: string, selected: string[] = []): Promise<ClosingDto> {
    const { campaignId } = master
    const play = await loadPlay(campaignId, id)
    const viewer = await loadViewer(campaignId, master.userId)
    const closing = play.closing ?? emptyClosing()
    const [notes, script, recordings, plan, journal, analysisId, material, time] = await Promise.all([
        loadNotes(campaignId, id),
        usedScript(play),
        recordingsOf(campaignId, play.recordings),
        planDocOf(campaignId),
        journalNotes(viewer, [...closing.shared, ...selected]),
        analysisIdOf(play),
        materialOf(play),
        playTime(campaignId, id),
    ])
    const analysis = await analyses().findOne({ _id: analysisId, campaignId }, { projection: { status: 1 } })
    const { sequence, byId } = planTree(contentOf(plan))
    return {
        campaignId,
        canEdit: master.status === "active",
        play: summaryDto(play),
        closing,
        ...time,
        notes: notes.map(({ id, kind, text, at }) => ({ id, kind, text, at })),
        journal,
        scenes: script.scenes.map(({ id, title }) => ({ id, title, mark: play.scenes[id]?.mark ?? null })),
        ...recordings,
        sessions: sequence.flatMap((node) => (node.kind === "session" ? [{ id: node.id, title: node.title, chapter: byId.get(node.parentId ?? "")?.title ?? "" }] : [])),
        analysis: { id: analysisId, status: analysis?.status ?? "none", waiting: play.status === "closed" && !!play.analyze && material.busy },
    }
}

/** As mais recentes, mais as que já estavam escolhidas. */
async function journalNotes(viewer: Awaited<ReturnType<typeof loadViewer>>, chosen: string[]): Promise<ClosingDto["journal"]> {
    const filter = noteVisibilityFilter(viewer)
    const [recent, kept] = await Promise.all([JournalNotes.find(filter).sort({ updatedAt: -1, _id: -1 }).limit(NOTES).lean<JournalNoteDoc[]>(), chosen.length ? JournalNotes.find({ ...filter, _id: { $in: chosen } }).lean<JournalNoteDoc[]>() : []])
    const rows = [...new Map([...recent, ...kept].map((note) => [String(note._id), note])).values()]
    const members = await MemberModel.find({ campaignId: viewer.campaignId, status: "joined", _id: { $in: [...new Set(rows.map((note) => note.memberId))] } }).select({ userId: 1 }).lean()
    const labels = await userLabels(members.map((member) => member.userId))
    const names = new Map(members.map((member) => [String(member._id), labels.get(member.userId)?.name ?? "Jogador"]))
    return rows.flatMap((note) => (names.has(note.memberId) ? [{ id: String(note._id), title: note.title, excerpt: excerpt(note.body), author: note.memberId === viewer.memberId ? null : names.get(note.memberId)! }] : []))
}

const read = ({ summary, notes, without, shared }: ClosingInput) => JSON.stringify([summary, [...notes].sort(), [...without].sort(), [...shared].sort()])
export async function saveClosing(master: Master, id: string, input: ClosingInput, revision: number, operation: string) {
    await change(master, id, operation, { action: "preencher-encerramento" }, async (play, viewer, session) => {
        const before = play.closing ?? emptyClosing()
        if (before.revision !== revision) throw playConflict()
        const closing = await closingOf(viewer, play, input, session)
        if (input.elapsed !== undefined) await closePlayTime(viewer.campaignId, id, operation, input.elapsed, input.elapsedVersion ?? null, session)
        // Dizer se a sessão terminou não muda o que a análise lê, só a comparação com o roteiro.
        if (play.status === "closed" && before.finished !== closing.finished) await redoPlan(play, session)
        return { closing, ...(play.status === "closed" && !awaitsRequest(play) && read(before) !== read(closing) ? { analyze: randomUUID() } : {}) }
    })
    if (input.elapsed !== undefined) await notifyArcs(master.campaignId, master.userId)
    await announcePlan(master.campaignId, id)
}

/** Sessão jogada sem o Escudo, ou em outro dia. Nasce encerrada, com o roteiro de agora quando ela estava no plano. */
export async function registerPlay(master: Master, input: ManualPlayInput, operation: string): Promise<string> {
    if (input.startedAt > Date.now()) throw new DomainError(400, "Escolha uma data que já passou.")
    const { id, viewer, created } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        requirePlayable(viewer)
        const { campaignId } = viewer
        // Escrever na campanha faz pedidos simultâneos se esperarem: o segundo já encontra a sessão ou a gravação do primeiro.
        await CampaignModel.updateOne({ _id: campaignId }, { $set: { updatedAt: new Date() } }, { session })
        const known = await plays().findOne({ campaignId, operations: operation }, { session, projection: { _id: 1 } })
        if (known) return { id: known._id, viewer, created: false }
        for (const recording of input.recordings) await requireRecording(campaignId, recording, session)
        if (input.recordings.length && (await plays().findOne({ campaignId, recordings: { $in: input.recordings } }, { session, projection: { _id: 1 } }))) throw new DomainError(409, "Uma das gravações já faz parte de outra partida.", "RECORDING_LINKED")
        const id = randomUUID()
        const { current, scenes, clues } = emptyPlay()
        const planned = input.sessionId === null ? null : await keepScript(viewer, input.sessionId, session)
        const base = { _id: id }
        const doc: PlayDoc = {
            ...base,
            campaignId,
            sessionId: input.sessionId,
            origin: "manual",
            title: input.title || planned!.node.title,
            chapter: planned?.chapter ?? "",
            status: "closed",
            versions: [{ ...(planned ? await planned.save() : { version: null, plan: await keepPlayed(viewer, session) }), at: input.startedAt, summary: planned?.node.summary ?? "" }],
            current,
            scenes,
            clues,
            recordings: input.recordings,
            closing: await closingOf(viewer, base, { summary: input.summary, notes: [], without: [], shared: [], finished: input.finished }, session),
            analyze: randomUUID(),
            operations: [operation],
            revision: 1,
            startedAt: input.startedAt,
            endedAt: input.endedAt,
            createdBy: viewer.userId,
        }
        await plays().insertOne(doc, { session })
        if (input.elapsed) await closePlayTime(campaignId, id, operation, input.elapsed, null, session)
        return { id, viewer, created: true }
    })
    if (created) {
        await auditPlay(master.userId, id, { action: "registrar" })
        await notifyPlay(viewer.campaignId, viewer.ownerId)
        if (input.elapsed) await notifyArcs(viewer.campaignId, viewer.ownerId)
        await handOver(id)
    }
    return id
}

/** Entrega à análise uma sessão reconstruída do histórico (DND-145). Pedir de novo não muda nada. */
export async function analyzePlay(master: Master, id: string, operation: string) {
    await change(master, id, operation, { action: "analisar" }, async (play, _viewer, session) => {
        if (!awaitsRequest(play)) return false
        if (!(await materialOf(play, session)).ready && !play.recordings.length) throw new DomainError(400, "Conte o que aconteceu nesta sessão antes de pedir a análise.", "NOTHING_TO_READ")
        return { analyze: randomUUID() }
    })
}

/** Liga a partida a outra sessão do plano, ou a nenhuma. O que já foi decidido na revisão fica; só a comparação com o roteiro é refeita. */
export async function linkPlan(master: Master, id: string, sessionId: string | null, operation: string) {
    await change(master, id, operation, { action: "trocar-sessao-do-plano" }, async (play, viewer, session) => {
        if (play.status === "open") throw new DomainError(409, "Encerre a partida antes de trocar a sessão do plano.", "PLAY_OPEN")
        if (play.sessionId === sessionId) return false
        if (play.versions.length >= L.versions) throw new DomainError(400, "Esta partida já trocou de roteiro vezes demais.", "PLAY_LIMIT")
        const planned = sessionId === null ? null : await keepScript(viewer, sessionId, session)
        const version = { ...(planned ? await planned.save() : { version: null, plan: await keepPlayed(viewer, session) }), at: Date.now(), summary: planned?.node.summary ?? "" }
        await redoPlan(play, session)
        // O que foi jogado continua sendo do roteiro de antes. Só na primeira troca se sabe de qual sessão ele é.
        const end = play.endedAt ?? play.startedAt
        const used = play.versions.some((row) => row.at > end) ? play.versions : play.versions.map((row) => ({ ...row, sessionId: play.sessionId }))
        return { sessionId, title: planned?.node.title ?? play.title, chapter: planned?.chapter ?? "", versions: [...used, version] }
    })
    await announcePlan(master.campaignId, id)
}

/**
 * A comparação com o roteiro volta à fila. A posse também cai: uma passada em andamento leu a partida de antes, e o que ela gravasse agora
 * seria do outro roteiro.
 */
async function redoPlan(play: PlayDoc, session: ClientSession) {
    const id = await analysisIdOf(play, session)
    const redo = await stages().updateOne({ _id: `${id}:plan` }, { $set: { state: "pending", attempts: 0, next: 0, updatedAt: Date.now() }, $unset: { code: 1 } }, { session })
    await analyses().updateOne(
        { _id: id, campaignId: play.campaignId, ...(redo.matchedCount ? {} : { status: { $in: ACTIVE_ANALYSIS } }) },
        { $set: { status: "queued", next: 0, updatedAt: Date.now() }, $unset: { claim: 1, until: 1 }, $inc: { revision: 1 } },
        { session },
    )
}
async function announcePlan(campaignId: string, id: string) {
    const analysis = await analyses().findOne({ _id: await analysisIdOf(await loadPlay(campaignId, id)), campaignId, status: "queued" })
    if (!analysis) return
    await notifyAnalysis(analysis)
    wakeAnalyses()
}

import { plays, type PlayDoc } from "../../models/plays"
import { sessionBlocks, sessionVersions, type SessionVersionDoc } from "../../models/session-prep"
import { isLived } from "../../chapters/sessions"
import { PLAY_LIMITS as L } from "../../play/constants"
import type { PlayDto, PlayScriptDto, PlayStateDto, PlaySummaryDto, PlaysDto } from "../../play/dto"
import { sameScript } from "../../play/rules"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { resourcesOf } from "../../session-prep/resources"
import type { PrepBlock } from "../../session-prep/types"
import { planDocOf } from "../chapters/round"
import { journalLinkTargets } from "../journal/markdown"
import type { Master } from "../materials/access"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { requireSession } from "../session-prep/access"
import { scenesOf } from "../session-prep/blocks"
import { blockDto, citedOf, stockOf } from "../session-prep/queries"
import { loadPrepVersion, readScript } from "../session-prep/versions"
import { loadNotes, loadPlay, stateOf } from "./access"
import { recordingsOf } from "./recordings"

/** Leituras do Escudo do Mestre (DND-131). Nenhuma cria partida, versão ou qualquer outra coisa. */
const summaryDto = ({ _id: id, sessionId, title, chapter, status, startedAt, endedAt }: PlayDoc): PlaySummaryDto => ({ id, sessionId, title, chapter, status, startedAt, endedAt })

export async function readPlays(master: Master): Promise<PlaysDto> {
    const { campaignId } = master
    const [plan, open, past, blocks] = await Promise.all([
        planDocOf(campaignId),
        plays().findOne({ campaignId, status: "open" }),
        plays().find({ campaignId, status: "closed" }).sort({ startedAt: -1 }).limit(L.past).toArray(),
        sessionBlocks().find({ campaignId, removed: false }, { projection: { sessionId: 1, sceneId: 1 } }).toArray(),
    ])
    const content = contentOf(plan)
    const lived = await livedEntries(campaignId, content)
    const tree = planTree(content)
    const written = new Set(blocks.flatMap((block) => (block.sceneId ? [] : [block.sessionId])))
    return {
        campaignId,
        canEdit: master.status === "active",
        open: open && summaryDto(open),
        past: past.map(summaryDto),
        sessions: tree.sequence.flatMap((node) => {
            const chapter = tree.byId.get(node.parentId ?? "")
            if (node.kind !== "session" || !chapter) return []
            const scenes = scenesOf(content, node.id).length
            return [{ id: node.id, title: node.title, chapter: { id: chapter.id, title: chapter.title }, lived: isLived(content, node.id, lived), scenes, written: scenes > 0 || written.has(node.id) }]
        }),
    }
}

interface Script {
    scenes: SessionVersionDoc["scenes"]
    blocks: readonly PrepBlock[]
}
const EMPTY: Script = { scenes: [], blocks: [] }
const summaryOf = (content: PlanContent, sessionId: string) => content.nodes.find((node) => node.id === sessionId && node.kind === "session")?.summary

/** O texto vem do roteiro pedido; nomes, fichas e recursos ligados são os de agora. */
async function scriptDto(master: Master, content: PlanContent, head: PlayScriptDto["session"], script: Script, { play = null, texts = [] }: { play?: PlayDoc | null; texts?: string[] } = {}): Promise<PlayScriptDto> {
    const { campaignId } = master
    const blocks = script.blocks.filter((block) => !block.removed)
    const last = await plays().find({ campaignId, status: "closed", ...(play ? { startedAt: { $lt: play.startedAt } } : {}) }).sort({ startedAt: -1 }).limit(1).next()
    const previous = last && (await previousDto(last))
    const mentioned = [...texts, ...(previous?.facts ?? [])].flatMap((text) => journalLinkTargets(text).flatMap((target) => ("entryId" in target ? [target.entryId] : [])))
    const [{ docs, ...cited }, past] = await Promise.all([
        citedOf(master, blocks, [...script.scenes.flatMap((scene) => scene.involved), ...mentioned]),
        plays().find({ campaignId, sessionId: head.id, status: "closed", ...(play ? { _id: { $ne: play._id } } : {}) }, { projection: { scenes: 1 } }).sort({ startedAt: 1 }).toArray(),
    ])
    const stock = await stockOf(campaignId, docs)
    const live = new Map(content.nodes.map((node) => [node.id, node]))
    const alive = (id: string | null | undefined, rows: readonly { id: string }[]) => (id && rows.some((row) => row.id === id) ? id : null)
    return {
        ...cited,
        session: head,
        scenes: script.scenes.map(({ id, title, summary, involved, ...links }) => {
            const { sceneId = null, imageId = null } = live.get(id) ?? links
            return { id, title, summary, involved, resources: resourcesOf({ id, title, sceneId, imageId }, blocks, stock), sceneId: alive(sceneId, stock.scenes), imageId: alive(imageId, stock.images) }
        }),
        blocks: blocks.map(blockDto),
        before: Object.fromEntries(past.flatMap((row) => Object.entries(row.scenes).flatMap(([id, { mark, at }]) => (mark ? [[id, { mark, at }]] : [])))),
        previous,
    }
}
async function previousDto(play: PlayDoc): Promise<NonNullable<PlayScriptDto["previous"]>> {
    const { version } = play.versions.at(-1)!
    const [notes, doc] = await Promise.all([loadNotes(play.campaignId, play._id), version === null ? null : sessionVersions().findOne({ campaignId: play.campaignId, sessionId: play.sessionId, version }, { projection: { "scenes.id": 1, "scenes.title": 1 } })])
    return { ...summaryDto(play), postponed: (doc?.scenes ?? []).flatMap((scene) => (play.scenes[scene.id]?.mark === "postponed" ? [scene.title] : [])), facts: notes.filter((note) => note.kind === "fact").map((note) => note.text) }
}
const headOf = (content: PlanContent, id: string): PlayScriptDto["session"] => {
    const node = requireSession(content, id)
    return { id, title: node.title, summary: node.summary, chapter: content.nodes.find((row) => row.id === node.parentId)?.title ?? "" }
}

/** O roteiro como está agora, para consultar sem partida. */
export async function readCurrentScript(master: Master, sessionId: string): Promise<PlayScriptDto> {
    const content = contentOf(await planDocOf(master.campaignId))
    return scriptDto(master, content, headOf(content, sessionId), await readScript(master.campaignId, sessionId, content))
}

export async function readPlay(master: Master, id: string): Promise<PlayDto> {
    const { campaignId } = master
    // A partida antes dos registros: a revisão que vai na resposta nunca é mais nova do que o conteúdo.
    const play = await loadPlay(campaignId, id)
    const [plan, notes] = await Promise.all([planDocOf(campaignId), loadNotes(campaignId, id)])
    const content = contentOf(plan)
    const planned = summaryOf(content, play.sessionId)
    const { version, summary } = play.versions.at(-1)!
    const [used, now, recordings] = await Promise.all([version === null ? EMPTY : loadPrepVersion(campaignId, play.sessionId, version), planned !== undefined ? readScript(campaignId, play.sessionId, content) : null, recordingsOf(campaignId, play.recordings)])
    return {
        campaignId,
        canEdit: master.status === "active",
        revision: play.revision,
        play: summaryDto(play),
        state: stateOf(play, notes),
        script: await scriptDto(master, content, { id: play.sessionId, title: play.title, summary, chapter: play.chapter }, used, { play, texts: notes.map((note) => note.text) }),
        versions: play.versions.map(({ version, at }) => ({ version, at })),
        changed: play.status === "open" && now !== null && !sameScript({ ...used, summary }, { ...now, summary: planned! }),
        ...recordings,
    }
}

export async function readPlayState(master: Master, id: string): Promise<PlayStateDto> {
    const play = await loadPlay(master.campaignId, id)
    const notes = await loadNotes(master.campaignId, id)
    return { revision: play.revision, play: summaryDto(play), state: stateOf(play, notes) }
}

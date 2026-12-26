import { plays, type PlayDoc } from "../../models/plays"
import { Scenes } from "../../models/scenes"
import { sessionBlocks, sessionVersions } from "../../models/session-prep"
import { isLived } from "../../chapters/sessions"
import { PLAY_LIMITS as L } from "../../play/constants"
import type { PlayDto, PlayScriptDto, PlayStateDto, PlaySummaryDto, PlaysDto } from "../../play/dto"
import { sameScript } from "../../play/rules"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { resourcesOf } from "../../session-prep/resources"
import { objectId } from "../../scenes/schema"
import { planDocOf } from "../chapters/round"
import { journalLinkTargets } from "../journal/markdown"
import type { Master } from "../materials/access"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { requireSession } from "../session-prep/access"
import { scenesOf } from "../session-prep/blocks"
import { blockDto, citedOf, stockOf } from "../session-prep/queries"
import { readScript } from "../session-prep/versions"
import { placedBlocks, targetOf } from "../../session-routes/effective"
import { playRoute } from "../session-routes/access"
import { loadNotes, loadPlay, routeIn, stateOf, usedScript, type UsedScript } from "./access"
import { initialPace, plannedMinutes } from "./pacing"
import { recordingsOf } from "./recordings"

/** Leituras do Escudo do Mestre (DND-131). Nenhuma cria partida, versão ou qualquer outra coisa. */
export const summaryDto = ({ _id: id, sessionId, title, chapter, status, startedAt, when, endedAt }: PlayDoc): PlaySummaryDto => ({ id, sessionId, title, chapter, status, startedAt, ...(when ? { when } : {}), endedAt })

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

const summaryOf = (content: PlanContent, sessionId: string | null) => content.nodes.find((node) => node.id === sessionId && node.kind === "session")?.summary

/** O texto vem do roteiro pedido; nomes, fichas e recursos ligados são os de agora. */
async function scriptDto(master: Master, content: PlanContent, head: PlayScriptDto["session"], script: UsedScript, { play = null, texts = [], minutes = null }: { play?: PlayDoc | null; texts?: string[]; /** Duração da noite no roteiro. */ minutes?: number | null } = {}): Promise<PlayScriptDto> {
    const { campaignId } = master
    const { route } = script
    // Cada pista vem na cena em que o caminho da partida a deixa: todas as abas do Escudo leem o mesmo lugar.
    const blocks = (route ? placedBlocks(script, route) : script.blocks).filter((block) => !block.removed)
    const last = await plays().find({ campaignId, status: "closed", ...(play ? { startedAt: { $lt: play.startedAt } } : {}) }).sort({ startedAt: -1 }).limit(1).next()
    const previous = last && (await previousDto(last))
    const mentioned = [...texts, ...(previous?.facts ?? [])].flatMap((text) => journalLinkTargets(text).flatMap((target) => ("entryId" in target ? [target.entryId] : [])))
    const [{ docs, ...cited }, past] = await Promise.all([
        citedOf(master, blocks, [...script.scenes.flatMap((scene) => scene.involved), ...mentioned]),
        head.id === null ? [] : plays().find({ campaignId, sessionId: head.id, status: "closed", ...(play ? { _id: { $ne: play._id } } : {}) }, { projection: { scenes: 1 } }).sort({ startedAt: 1 }).toArray(),
    ])
    const live = new Map(content.nodes.map((node) => [node.id, node]))
    const linksOf = (scene: { id: string; sceneId?: string | null; imageId?: string | null }) => live.get(scene.id) ?? scene
    const linked = script.scenes.flatMap((scene) => linksOf(scene).sceneId ?? []).filter((id) => objectId.safeParse(id).success)
    const [stock, found] = await Promise.all([stockOf(campaignId, docs), linked.length ? Scenes.find({ campaignId, _id: { $in: linked } }).distinct("_id") : []])
    const tableScenes = new Set(found.map(String))
    const alive = (id: string | null | undefined, rows: readonly { id: string }[]) => (id && rows.some((row) => row.id === id) ? id : null)
    return {
        ...cited,
        session: head,
        scenes: script.scenes.map((scene) => {
            const { id, title, summary, involved } = scene
            const { sceneId = null, imageId = null } = linksOf(scene)
            const exists = !!sceneId && tableScenes.has(sceneId)
            return { id, title, summary, involved, resources: resourcesOf({ id, title, sceneId, imageId }, blocks, stock), sceneId: exists ? sceneId : null, imageId: alive(imageId, stock.images), link: exists ? "linked" : sceneId ? "lost" : "none" }
        }),
        blocks: blocks.map(blockDto),
        route: route ? { key: route.key, target: targetOf(route, minutes), scenes: routeIn(script)!, ...(route.adapted ? { adapted: true as const } : {}) } : null,
        before: Object.fromEntries(past.flatMap((row) => Object.entries(row.scenes).flatMap(([id, { mark, at }]) => (mark ? [[id, { mark, at }]] : [])))),
        previous,
    }
}
async function previousDto(play: PlayDoc): Promise<NonNullable<PlayScriptDto["previous"]>> {
    const version = play.versions.at(-1)?.version ?? null
    const [notes, doc] = await Promise.all([loadNotes(play.campaignId, play._id), version === null || play.sessionId === null ? null : sessionVersions().findOne({ campaignId: play.campaignId, sessionId: play.sessionId, version }, { projection: { "scenes.id": 1, "scenes.title": 1 } })])
    return { ...summaryDto(play), postponed: (doc?.scenes ?? []).flatMap((scene) => (play.scenes[scene.id]?.mark === "postponed" ? [scene.title] : [])), facts: notes.filter((note) => note.kind === "fact").map((note) => note.text) }
}
const headOf = (content: PlanContent, id: string): PlayScriptDto["session"] => {
    const node = requireSession(content, id)
    return { id, title: node.title, summary: node.summary, chapter: content.nodes.find((row) => row.id === node.parentId)?.title ?? "" }
}

/** O roteiro como está agora, para consultar sem partida. */
export async function readCurrentScript(master: Master, sessionId: string): Promise<PlayScriptDto> {
    const { campaignId } = master
    const plan = await planDocOf(campaignId)
    const content = contentOf(plan)
    const head = headOf(content, sessionId)
    const [script, route, minutes] = await Promise.all([readScript(campaignId, sessionId, content), playRoute(campaignId, sessionId, content), plannedMinutes(campaignId, plan)])
    return scriptDto(master, content, head, { ...script, ...(route ? { route } : {}) }, { minutes })
}

export async function readPlay(master: Master, id: string): Promise<PlayDto> {
    const { campaignId } = master
    // A partida antes dos registros: a revisão que vai na resposta nunca é mais nova do que o conteúdo.
    const play = await loadPlay(campaignId, id)
    const [plan, notes] = await Promise.all([planDocOf(campaignId), loadNotes(campaignId, id)])
    const content = contentOf(plan)
    const planned = summaryOf(content, play.sessionId)
    const summary = play.versions.at(-1)?.summary ?? ""
    const used = await usedScript(play)
    const [suggested, now, recordings] = await Promise.all([play.status === "open" ? initialPace(campaignId, play.sessionId, plan, used) : null, planned !== undefined && play.sessionId !== null ? readScript(campaignId, play.sessionId, content) : null, recordingsOf(campaignId, play.recordings)])
    return {
        campaignId,
        canEdit: master.status === "active",
        revision: play.revision,
        now: Date.now(),
        play: summaryDto(play),
        state: stateOf(play, notes),
        suggestedPace: suggested && suggested.suggested,
        script: await scriptDto(master, content, { id: play.sessionId, title: play.title, summary, chapter: play.chapter }, used, { play, texts: notes.map((note) => note.text), minutes: used.route ? await plannedMinutes(campaignId, plan) : null }),
        versions: play.versions.map(({ version, at }) => ({ version, at })),
        changed: play.status === "open" && now !== null && !sameScript({ ...used, summary }, { ...now, summary: planned! }),
        ...recordings,
    }
}

export async function readPlayState(master: Master, id: string): Promise<PlayStateDto> {
    const play = await loadPlay(master.campaignId, id)
    const notes = await loadNotes(master.campaignId, id)
    return { revision: play.revision, now: Date.now(), play: summaryDto(play), state: stateOf(play, notes) }
}

import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { SessionPrepDoc } from "../../models/session-prep"
import type { CampaignPlanDoc } from "../../models/plan"
import type { PlaceGround } from "../../models/scene-prep"
import type { MadePlace } from "../scene-prep/ground"
import { applyEdit, linksPlace, PlanError } from "../../plan/commands"
import type { PlanCommand } from "../../plan/schema"
import type { PlanContent } from "../../plan/types"
import { bodyImages } from "../../journal/blocks"
import { aliveIn, placeBlock, sceneIndex } from "../../session-prep/arrange"
import { fitsPlace, PREP_BLOCK_LABELS, PREP_LIMITS as L, type PrepAlert } from "../../session-prep/constants"
import { acceptSuggestion, sameContent, settledPlace } from "../../session-prep/merge"
import type { BlockAddInput, BlockCommand, PrepContent, SceneCommand } from "../../session-prep/schema"
import { independentRoutes, refsOf, textsOf, type PrepBlock } from "../../session-prep/types"
import { requestDistribution } from "../cast/distribution/request"
import { planDocOf } from "../chapters/round"
import type { PreparationDecision } from "../../preparation-telemetry-catalog"
import { countSuggestions } from "../preparation-telemetry"
import { catalogNames } from "../journal/catalog"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { contentOf, planConflict, storePlan } from "../plan/plan"
import { notifyPlan } from "../plan/realtime"
import { aliveResources, checkReferences } from "../plan/references"
import { snapshot } from "../plan/versions"
import { blockMissing, isPlayed, livedSession, playedScene, prepConflict, requireSession } from "./access"
import { storePrepBlocks } from "./blocks"
import { announce } from "./commands"
import { beforeEdit, ensurePrep, existingEntries, readScript } from "./versions"
import { hasHappened } from "../../plan/view"
import { livedEntries } from "../plan/facts"

/** Edição do roteiro pelo mestre (DND-130). Cada trecho tem a sua revisão: mexer num não atrapalha quem mexe em outro. */

export interface Editing {
    viewer: JournalViewer
    session: ClientSession
    plan: CampaignPlanDoc
    content: PlanContent
    /** Entradas ligadas ao plano que estão marcadas como acontecidas. */
    lived: ReadonlySet<string>
    prep: SessionPrepDoc
    scenes: Awaited<ReturnType<typeof readScript>>["scenes"]
    blocks: PrepBlock[]
    /** Cópia guardada antes desta edição, se houve uma. */
    version: number | null
}
/** O roteiro de uma sessão dentro de uma transação do mestre já aberta. `keep`: guarda uma cópia antes, mesmo que ele tenha acabado de editar. */
export async function openScript(viewer: JournalViewer, session: ClientSession, sessionId: string, { keep = false, kind = "auto" }: { keep?: boolean; kind?: "auto" | "reconcile" } = {}): Promise<Editing> {
    const plan = await planDocOf(viewer.campaignId, session)
    const content = contentOf(plan)
    const node = requireSession(content, sessionId)
    const lived = await livedEntries(viewer.campaignId, content, session)
    if (hasHappened(node, lived)) throw livedSession()
    const prep = await ensurePrep(viewer.campaignId, viewer.ownerId, sessionId, session)
    const script = await readScript(viewer.campaignId, sessionId, content, session)
    const version = await beforeEdit(prep, script, session, keep, kind)
    return { viewer, session, plan: plan!, content, lived, prep, ...script, version }
}
export async function editScript<T>(master: Master, sessionId: string, fn: (editing: Editing) => Promise<T>, keep = false): Promise<T> {
    const editing = ownerTransaction(master.campaignId, master.userId, async (viewer, session) => fn(await openScript(viewer, session, sessionId, { keep })))
    return editing.catch((error: { code?: number }) => {
        throw error.code === 11000 ? prepConflict() : error
    })
}

const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const full = () => new DomainError(400, `Uma cena aceita até ${L.blocks} trechos. Remova algum antes.`, "PREP_LIMIT")

/** Só o que entrou agora precisa existir: algo excluído depois não impede salvar outra mudança. */
async function checkContent({ viewer, session, scenes }: Editing, content: PrepContent, before: PrepContent | null) {
    const known = new Set((before ? refsOf(before) : []).map((ref) => ref.id))
    const added = refsOf(content).filter((ref) => !known.has(ref.id))
    const entries = [...new Set(added.flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])))]
    if ((await existingEntries(viewer.campaignId, entries, session)).size !== entries.length) throw wrong("Um registro escolhido não existe mais na campanha.")
    const catalog = added.flatMap((ref) => (ref.type === "catalog" ? [{ kind: ref.kind, id: ref.id }] : []))
    if (catalog.length && (await catalogNames(catalog, session)).size !== new Set(catalog.map((ref) => `${ref.kind}:${ref.id}`)).size) throw wrong("Algo escolhido não está mais no catálogo.")
    const had = new Set((before ? textsOf(before) : []).flatMap(bodyImages))
    const images = [...new Set(textsOf(content).flatMap(bodyImages))].filter((id) => !had.has(id))
    if ((await aliveResources(viewer.campaignId, { scenes: [], images }, session)).size !== images.length) throw wrong("Uma imagem escolhida não está mais na biblioteca da campanha.")
    if (content.kind !== "clue") return
    const places = new Set([...scenes.map((scene) => scene.id), ...(before?.kind === "clue" ? before.ways.flatMap((way) => way.sceneId ?? []) : [])])
    if (content.ways.some((way) => way.sceneId && !places.has(way.sceneId))) throw wrong("A cena de uma das formas de descobrir não está mais na sessão.")
}
const alertsOf = (content: PrepContent): PrepAlert[] => (content.kind === "clue" && content.important && independentRoutes(content.ways) < L.routes ? ["single"] : [])

function checkPlace({ content, lived, scenes, blocks }: Editing, kind: PrepContent["kind"], sceneId: string | null, id: string) {
    if (sceneId && !scenes.some((scene) => scene.id === sceneId)) throw wrong("Esta cena não está mais na sessão.")
    if (sceneId && isPlayed(content, sceneId, lived)) throw playedScene()
    if (!fitsPlace(kind, Boolean(sceneId))) throw wrong(`${PREP_BLOCK_LABELS[kind]} não fica ${sceneId ? "dentro de uma cena" : "fora das cenas"}.`)
    const there = aliveIn(blocks, sceneId).filter((block) => block.id !== id)
    if (there.length >= L.blocks) throw full()
    if (kind === "pace" && there.some((block) => block.content.kind === "pace")) throw wrong("Esta cena já tem duração e ritmo.")
}

/** Um trecho novo no lugar pedido, conferido como em qualquer edição do mestre. Quem chama grava. Repetido, nada muda. */
export async function placedBlock(editing: Editing, sessionId: string, input: BlockAddInput): Promise<PrepBlock[]> {
    const { blocks } = editing
    checkPlace(editing, input.content.kind, input.sceneId, input.id)
    await checkContent(editing, input.content, null)
    if (blocks.some((block) => block.id === input.id)) return blocks
    const block: PrepBlock = { id: input.id, sessionId, sceneId: input.sceneId, order: 0, content: input.content, trace: [], alerts: alertsOf(input.content), edited: true, locked: false, removed: false, suggestion: null, revision: 1 }
    return placeBlock(blocks, block, input.sceneId, input.index)
}

export async function addBlock(master: Master, sessionId: string, input: BlockAddInput) {
    await editScript(master, sessionId, async (editing) => storePrepBlocks(editing.viewer.campaignId, editing.blocks, await placedBlock(editing, sessionId, input), editing.session))
    await announce(master, sessionId, "adicionar-trecho", { kind: input.content.kind })
    await requestDistribution(master.campaignId, master.userId, sessionId)
}

/** O que a ação fez com o que a IA escreveu. Nulo quando o trecho já era do mestre, ou quando nada foi decidido. */
function decisionOf(block: PrepBlock, command: BlockCommand): PreparationDecision | null {
    if (command.type === "suggestion") return command.use ? "accepted" : "discarded"
    if (block.edited) return null
    if (command.type === "remove") return "discarded"
    return command.type === "edit" && !sameContent(command.content, block.content) ? "adjusted" : null
}

export async function commandBlock(master: Master, sessionId: string, blockId: string, revision: number, command: BlockCommand) {
    const { kind, decision } = await editScript(
        master,
        sessionId,
        async (editing) => {
            const { viewer, session, blocks, content, lived } = editing
            const block = blocks.find((row) => row.id === blockId && !row.removed)
            if (!block) throw blockMissing()
            if (block.revision !== revision) throw prepConflict()
            if (block.sceneId && isPlayed(content, block.sceneId, lived)) throw playedScene()
            const next = await changed(editing, block, command)
            await storePrepBlocks(viewer.campaignId, blocks, next, session)
            return { kind: block.content.kind, decision: decisionOf(block, command) }
        },
        command.type === "remove" || (command.type === "suggestion" && command.use),
    )
    if (decision) countSuggestions("sessions", decision)
    await announce(master, sessionId, command.type, { kind })
    if (command.type !== "lock") await requestDistribution(master.campaignId, master.userId, sessionId)
}

/** Um trecho com outro conteúdo, conferido como em qualquer edição do mestre. */
export async function rewritten(editing: Editing, block: PrepBlock, content: PrepContent): Promise<PrepBlock> {
    await checkContent(editing, content, block.content)
    return { ...block, content, alerts: alertsOf(content), edited: true }
}

async function changed(editing: Editing, block: PrepBlock, command: BlockCommand): Promise<PrepBlock[]> {
    const { blocks } = editing
    const swap = (next: PrepBlock) => blocks.map((row) => (row === block ? next : row))
    switch (command.type) {
        case "edit":
            if (command.content.kind !== block.content.kind) throw wrong("O tipo de um trecho não muda. Crie outro.")
            if (sameContent(command.content, block.content)) return [...blocks]
            // O mestre responde à dúvida que o trecho tinha, também na sugestão que a herdou. Uma dúvida só da sugestão é nova e continua.
            return swap(await rewritten(editing, block.alerts.includes("scene") ? settledPlace(block) : block, command.content))
        case "lock":
            return swap({ ...block, locked: command.locked })
        case "move":
            checkPlace(editing, block.content.kind, command.sceneId, block.id)
            // Levado para outra cena, o trecho é escolha do mestre: preparar de novo não o tira de lá.
            return placeBlock(blocks, command.sceneId === block.sceneId ? block : { ...settledPlace(block), edited: true }, command.sceneId, command.index)
        case "remove":
            return swap({ ...block, removed: true, suggestion: null })
        case "suggestion": {
            const { suggestion } = block
            if (!suggestion) throw blockMissing()
            return command.use ? acceptSuggestion(blocks, block, suggestion, randomUUID) : swap({ ...block, suggestion: null })
        }
    }
}

/** Grava no plano uma mudança feita na página do roteiro. A linha do tempo mostra o mesmo. `keep`: guarda uma cópia do plano antes, mesmo sem remover nada. */
export async function changePlan({ viewer, session, plan, content }: Editing, revision: number, commands: PlanCommand[], made?: MadePlace, keep = false) {
    if (plan.revision !== revision) throw planConflict()
    const after = (() => {
        try {
            return applyEdit(content, commands)
        } catch (error) {
            throw error instanceof PlanError ? new DomainError(400, error.message, error.code) : error
        }
    })()
    await checkReferences(viewer.campaignId, content, after, session)
    const removes = keep || commands.some((command) => command.type === "remove")
    const lastVersion = removes ? await snapshot(viewer, plan.lastVersion + 1, "auto", content, session) : plan.lastVersion
    await storePlan(viewer, plan, after, { operation: `session:${randomUUID()}`, lastVersion, originalVersion: plan.originalVersion }, session)
    if (linksPlace(commands)) await (await import("../scene-prep/ground")).markLinked(viewer.campaignId, content, after, session, made)
}

/** Uma cena nova na sessão, dentro da transação de quem chama. */
export async function addSceneIn(editing: Editing, sessionId: string, planRevision: number, { id, title, index }: { id: string; title: string; index: number | null }) {
    const { content, scenes } = editing
    if (scenes.length >= L.scenes * 2) throw new DomainError(400, `Uma sessão aceita até ${L.scenes * 2} cenas.`, "PREP_LIMIT")
    await changePlan(editing, planRevision, [{ type: "add", id, kind: "scene", parentId: sessionId, index: sceneIndex(content, sessionId, id, index), changes: { title } }])
}

export async function commandScene(master: Master, sessionId: string, planRevision: number, command: SceneCommand) {
    await editScript(
        master,
        sessionId,
        async (editing) => {
            const { content, lived, scenes } = editing
            const { id } = command
            if (command.type === "add") return addSceneIn(editing, sessionId, planRevision, command)
            if (!scenes.some((scene) => scene.id === id)) throw wrong("Esta cena não está mais na sessão.")
            if (isPlayed(content, id, lived)) throw playedScene()
            if (command.type === "edit") return changePlan(editing, planRevision, [{ type: "update", id, changes: { title: command.title, summary: command.summary } }])
            if (command.type === "move") return changePlan(editing, planRevision, [{ type: "move", id, parentId: sessionId, index: sceneIndex(content, sessionId, id, command.index) }])
            return changePlan(editing, planRevision, [{ type: "remove", id }])
        },
        command.type === "remove",
    )
    await announce(master, sessionId, `cena-${command.type}`)
    await notifyPlan(master.campaignId, master.userId)
    if (command.type === "remove") await requestDistribution(master.campaignId, master.userId, sessionId)
}

/** Liga à cena uma cena da mesa ou uma imagem que já existe. Nada é ativado nem mostrado aos jogadores. */
export const linkResource = (master: Master, sessionId: string, planRevision: number, sceneId: string, { kind, id }: { kind: "scene" | "image"; id: string | null }) =>
    linkResources(master, sessionId, planRevision, sceneId, kind === "scene" ? { sceneId: id } : { imageId: id })
/** A cena e a imagem de uma vez, numa só mudança do plano (DND-136). `ground`: de que texto da cena saiu o que a preparação do lugar liga. */
export async function linkResources(master: Master, sessionId: string, planRevision: number, sceneId: string, changes: { sceneId?: string | null; imageId?: string | null }, ground?: PlaceGround | null) {
    await editScript(master, sessionId, async (editing) => {
        if (!editing.scenes.some((scene) => scene.id === sceneId)) throw wrong("Esta cena não está mais na sessão.")
        await changePlan(editing, planRevision, [{ type: "update", id: sceneId, changes }], ground === undefined ? undefined : { id: sceneId, changes, ground })
    })
    await announce(master, sessionId, "ligar-recurso", { kind: Object.keys(changes).map((key) => (key === "sceneId" ? "scene" : "image")).join("+"), linked: Object.values(changes).some(Boolean) })
    await notifyPlan(master.campaignId, master.userId)
    if (changes.sceneId !== undefined) await requestDistribution(master.campaignId, master.userId, sessionId)
}

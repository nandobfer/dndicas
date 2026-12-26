import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { JournalEntries } from "../../models/journal"
import { plays } from "../../models/plays"
import { sessionBlocks, sessionPreps } from "../../models/session-prep"
import type { SessionRoutesDoc } from "../../models/session-routes"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import { hasHappened, type LivedEntries } from "../../plan/view"
import type { PrepBlock } from "../../session-prep/types"
import { refsOf } from "../../session-prep/types"
import { checkRoute, type OtherSession, type RouteCheckInput } from "../../session-routes/check"
import { ROUTE_LABELS } from "../../session-routes/constants"
import { cluePlaces, cluesOf, effectiveScript } from "../../session-routes/effective"
import { chosenRoute, type Route, type RouteScript, type ScriptBlock } from "../../session-routes/types"
import { planDocOf } from "../chapters/round"
import { loadPlanning, pacingOf } from "../defaults"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { isPlayed, requireSession } from "../session-prep/access"
import { scenesOf } from "../session-prep/blocks"
import { minutesOf } from "../session-prep/queries"
import { readScript } from "../session-prep/versions"
import { freshRoutes, loadRoutes, routesIn } from "./access"

/** Tudo de que as regras dos caminhos precisam (DND-175), lido junto: na tela, na edição, na escolha e no pedido à IA. */

export interface RouteContext {
    content: PlanContent
    lived: LivedEntries
    node: PlanNode
    doc: SessionRoutesDoc
    script: RouteScript<PlanNode & { played: boolean }, PrepBlock>
    minutes: number | null
    oneShot: boolean
    others: OtherSession[]
    happened: boolean
    /** Há uma partida em andamento nesta sessão. */
    playing: boolean
}

type LoadedBlock = Pick<PrepBlock, "sessionId" | "sceneId" | "order" | "content" | "locked" | "removed"> & { _id: string }

/** Os registros do Diário que são a própria pista. Os demais (um NPC, um lugar) só dizem de quem ela fala. */
async function revelationsOf(campaignId: string, blocks: readonly ScriptBlock[], session?: ClientSession): Promise<ReadonlySet<string>> {
    const ids = [...new Set(cluesOf(blocks).flatMap(({ content: { ref } }) => (ref?.type === "entry" ? [ref.id] : [])))]
    if (!ids.length) return new Set()
    return new Set((await JournalEntries.find({ campaignId, deletedAt: null, kind: "clue", _id: { $in: ids } }).select({ _id: 1 }).session(session ?? null).lean()).map((row) => String(row._id)))
}

/** O que as outras noites têm, já no caminho de cada uma. `revelations`: as pistas do Diário que esta sessão usa. */
async function othersOf(campaignId: string, content: PlanContent, sessionId: string, revelations: ReadonlySet<string>, session?: ClientSession): Promise<OtherSession[]> {
    const sessions = planTree(content).sequence.filter((node) => node.kind === "session" && node.id !== sessionId)
    if (!sessions.length) return []
    const rows = (await sessionBlocks().find({ campaignId, removed: false }, { session, projection: { sessionId: 1, sceneId: 1, order: 1, content: 1, locked: 1, removed: 1 } }).toArray()) as unknown as LoadedBlock[]
    const routes = await routesIn(campaignId, session)
    return sessions.map((node) => {
        const scenes = scenesOf(content, node.id)
        const ids = new Set(scenes.map((scene) => scene.id))
        const blocks = rows.flatMap(({ _id: id, ...block }): (ScriptBlock & { content: PrepBlock["content"] })[] => ((block.sceneId ? ids.has(block.sceneId) : block.sessionId === node.id) ? [{ id, ...block }] : []))
        const script: RouteScript = { scenes, blocks }
        const route: Route = routes.get(node.id) ?? chosenRoute(null)
        const now = effectiveScript(script, route)
        const places = cluePlaces(script, route)
        return {
            title: node.title,
            cites: new Set([...now.scenes.flatMap((scene) => scene.involved), ...now.blocks.flatMap((block) => refsOf(block.content).flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])))].filter((id) => revelations.has(id))),
            clues: new Set(cluesOf(blocks).flatMap((block) => (block.content.ref?.type === "entry" && revelations.has(block.content.ref.id) && !places.get(block.id)!.lost ? [block.content.ref.id] : []))),
        }
    })
}

/** As leituras são em sequência porque podem estar numa transação. */
export async function loadRouteContext(campaignId: string, sessionId: string, session?: ClientSession): Promise<RouteContext> {
    const plan = await planDocOf(campaignId, session)
    const content = contentOf(plan)
    const node = requireSession(content, sessionId)
    const lived = await livedEntries(campaignId, content, session)
    const { scenes, blocks } = await readScript(campaignId, sessionId, content, session)
    const doc = (await loadRoutes(campaignId, sessionId, session)) ?? freshRoutes(campaignId, sessionId)
    const prep = await sessionPreps().findOne({ _id: sessionId, campaignId }, { session, projection: { config: 1 } })
    const { pacing } = await pacingOf(campaignId, plan?.pacing)
    const { format } = await loadPlanning(campaignId, session)
    const others = await othersOf(campaignId, content, sessionId, await revelationsOf(campaignId, blocks.filter((block) => !block.removed), session), session)
    const open = await plays().findOne({ campaignId, sessionId, status: "open" }, { session, projection: { _id: 1 } })
    return {
        content, lived, node, doc, others,
        script: { scenes: scenes.map((scene) => ({ ...scene, played: isPlayed(content, scene.id, lived) })), blocks: blocks.filter((block) => !block.removed) },
        minutes: minutesOf(prep?.config, pacing),
        oneShot: format === "one_shot",
        happened: hasHappened(node, lived),
        playing: !!open,
    }
}

/** `pending`: o que falta na mesa, por cena. Não impede nada, e fora da tela não é preciso. */
export const checkInputOf = ({ script, content, minutes, oneShot, others }: RouteContext, pending: RouteCheckInput["pending"] = new Map()): RouteCheckInput => ({ script, content, minutes, oneShot, others, pending })

/** O que impede o caminho em uso com o roteiro de agora: ele serviu ao ser escolhido, mas o roteiro continuou mudando. Nulo: nada. */
export function chosenProblem(context: RouteContext): string | null {
    const route = chosenRoute(context.doc)
    return checkRoute(checkInputOf(context), route).find((issue) => issue.level === "block")?.text ?? null
}
/** Uma partida só começa num caminho que ainda serve. */
export async function requireUsableRoute(campaignId: string, sessionId: string, session: ClientSession) {
    const context = await loadRouteContext(campaignId, sessionId, session)
    const problem = chosenProblem(context)
    if (problem) throw new DomainError(409, `O caminho ${ROUTE_LABELS[chosenRoute(context.doc).key]} não serve mais para o roteiro. ${problem} Ajuste-o em Caminhos, no roteiro da sessão, ou volte ao Planejado.`, "ROUTE_BLOCKED")
}

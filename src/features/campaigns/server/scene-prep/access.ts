import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { PlanContent, PlanNode } from "../../plan/types"
import { livedEntries } from "../plan/facts"
import { planDocOf } from "../chapters/round"
import { contentOf } from "../plan/plan"
import { isPlayed, playedScene } from "../session-prep/access"

export const placeConflict = () => new DomainError(409, "A preparação deste lugar mudou em outra janela. Confira como ela está agora e tente de novo.", "REVISION_CONFLICT")
export const placeRunning = () => new DomainError(409, "Este lugar está sendo preparado. Espere terminar ou pare antes de mudar.", "PLACE_RUNNING")
const sceneMissing = () => new DomainError(404, "Esta cena não está mais no roteiro.", "NOT_FOUND")

export interface PlaceNode {
    node: PlanNode
    sessionId: string
    content: PlanContent
    planRevision: number
}
/** A cena do roteiro, onde ela estiver agora. `open`: ainda não foi jogada. */
export async function placeNode(campaignId: string, sceneId: string, { open = false, session }: { open?: boolean; session?: ClientSession } = {}): Promise<PlaceNode> {
    const plan = await planDocOf(campaignId, session)
    const content = contentOf(plan)
    const node = content.nodes.find((row) => row.id === sceneId)
    if (node?.kind !== "scene" || !node.parentId || content.nodes.find((row) => row.id === node.parentId)?.kind !== "session") throw sceneMissing()
    if (open && isPlayed(content, sceneId, await livedEntries(campaignId, content, session))) throw playedScene()
    return { node, sessionId: node.parentId, content, planRevision: plan!.revision }
}

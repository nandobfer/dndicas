import { DomainError } from "@/lib/api/route"
import { isLived } from "../../chapters/sessions"
import type { PlanContent, PlanNode } from "../../plan/types"
import { hasHappened, type LivedEntries } from "../../plan/view"

export const prepConflict = () => new DomainError(409, "O roteiro mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
export const sessionMissing = () => new DomainError(404, "Esta sessão não está mais no plano.", "NOT_FOUND")
export const blockMissing = () => new DomainError(404, "Este trecho não está mais no roteiro.", "NOT_FOUND")
export const prepRunning = () => new DomainError(409, "A preparação está em andamento. Espere terminar ou pare antes de mudar.", "SESSION_RUNNING")
export const livedSession = () => new DomainError(409, "Esta sessão já aconteceu ou está acontecendo e não pode ser preparada de novo.", "PLAN_LIVED")

export function requireSession(content: PlanContent, id: string): PlanNode {
    const node = content.nodes.find((row) => row.id === id)
    if (node?.kind !== "session") throw sessionMissing()
    return node
}
export function requireOpenSession(content: PlanContent, id: string, lived: LivedEntries): PlanNode {
    const node = requireSession(content, id)
    if (isLived(content, id, lived)) throw livedSession()
    return node
}

/** A cena já foi jogada: o roteiro dela fica como estava. */
export const isPlayed = (content: PlanContent, sceneId: string, lived: LivedEntries) => hasHappened(content.nodes.find((node) => node.id === sceneId), lived)
export const playedScene = () => new DomainError(409, "Esta cena já aconteceu e não muda mais.", "PLAN_LIVED")

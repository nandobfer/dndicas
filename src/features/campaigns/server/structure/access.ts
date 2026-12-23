import { DomainError } from "@/lib/api/route"

export const structureConflict = () => new DomainError(409, "A proposta mudou em outra janela. Confira como ela está agora e tente de novo.", "REVISION_CONFLICT")
export const structureMissing = () => new DomainError(404, "Este item não está mais na proposta.", "NOT_FOUND")
export const structureRunning = () => new DomainError(409, "A estruturação está em andamento. Espere terminar ou pare antes de mudar.", "STRUCTURE_RUNNING")

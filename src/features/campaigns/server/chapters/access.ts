import { DomainError } from "@/lib/api/route"

export const chapterConflict = () => new DomainError(409, "A preparação mudou em outra janela. Confira como ela está agora e tente de novo.", "REVISION_CONFLICT")
export const chapterMissing = () => new DomainError(404, "Este capítulo não está mais no plano.", "NOT_FOUND")
export const partMissing = () => new DomainError(404, "Este item não está mais na proposta.", "NOT_FOUND")
export const chapterRunning = () => new DomainError(409, "A preparação está em andamento. Espere terminar ou pare antes de mudar.", "CHAPTER_RUNNING")

/**
 * Identidade da ficha vinculada a um registro. Vínculos gravados antes da normalização do contrato podem ter o id em
 * maiúsculas: toda comparação e toda busca de vínculo passa por aqui.
 */
interface SubjectRef {
    kind: "character" | "npc"
    id: string
}

export const subjectRef = ({ kind, id }: SubjectRef): SubjectRef => ({ kind, id: id.toLowerCase() })
export const subjectKey = ({ kind, id }: SubjectRef) => `${kind}:${id.toLowerCase()}`
/** Valor do filtro de `draft.subject.id`, em qualquer grafia. */
export const subjectIds = (ids: string[]) => ({ $in: ids.map((id) => new RegExp(`^${id}$`, "i")) })

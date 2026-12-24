/** Quantos pedidos a estruturação faz depois da leitura (DND-161). Módulo puro. */

export interface ReadingSize {
    facts: number
    chars: number
}
/** Fatos por bloco ainda não lido, e o tamanho de cada um num pedido. */
export const USUAL_FACTS = 35
export const FACT_CHARS = 290
/** O elenco e os capítulos comuns, enquanto não há proposta para medir. */
const USUAL_CHAPTERS = 9
const USUAL_CAST_GROUPS = 3
/** Um a cada tantos fatos costuma virar ficha. */
const FACTS_PER_MEMBER = 8

export interface CallPlan {
    parts: number
    /** Pedidos por etapa, sem a conferência do modo Fiel. */
    stages: { survey: number; unify: number; foundation: number; cast: number; outline: number; milestones: number; cover: number }
    total: number
}
export function planCalls({ facts, chars }: ReadingSize, budget: { facts: number; share: number; count: number }, { chapters, faithful }: { chapters: number | null; faithful: boolean }): CallPlan {
    const parts = Math.max(1, Math.ceil(chars / budget.facts), Math.ceil(facts / budget.count))
    const split = parts > 1
    const stages = {
        survey: split ? parts + 1 : 0,
        unify: split ? 1 : 0,
        foundation: 1,
        cast: Math.max(USUAL_CAST_GROUPS, Math.ceil(facts / FACTS_PER_MEMBER / 10), Math.ceil(chars / budget.share)),
        outline: 1,
        milestones: Math.ceil((chapters ?? USUAL_CHAPTERS) / 3),
        cover: split ? Math.ceil(parts / 2) : 0,
    }
    // No modo Fiel, cada resposta passa por mais um pedido, que a confere com as fontes.
    return { parts, stages, total: Object.values(stages).reduce((sum, count) => sum + count, 0) * (faithful ? 2 : 1) }
}

/** Pedidos que resumem o que não cabe em `room`; zero quando cabe. */
export const condenseCalls = ({ facts, chars }: ReadingSize, room: number, budget: { share: number; count: number }) => (chars <= room ? 0 : Math.max(Math.ceil(chars / budget.share), Math.ceil(facts / budget.count)))

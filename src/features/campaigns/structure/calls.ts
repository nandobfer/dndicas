/** Quantos pedidos a estruturação faz depois da leitura (DND-161). Módulo puro. */

export interface ReadingSize {
    facts: number
    chars: number
}
/** Quantos nomes a união compara, com os que se repetem entre as partes, e quantas fichas saem dela. */
export interface CastSize {
    listed: number
    sheets: number
}
/** Fatos por bloco ainda não lido, e o tamanho de cada um num pedido. */
export const USUAL_FACTS = 35
export const FACT_CHARS = 290
/** O elenco e os capítulos comuns, enquanto não há proposta para medir. */
const USUAL_CHAPTERS = 9
const USUAL_CAST_GROUPS = 3
/** Um a cada tantos fatos costuma virar ficha: vale só para o que ainda não foi lido. */
const FACTS_PER_MEMBER = 8
export const usualMembers = (facts: number) => Math.ceil(facts / FACTS_PER_MEMBER)
/** Tamanho de um nome na lista que a união do elenco compara. */
const MEMBER_CHARS = 150

/** A união do elenco: a lista inteira num pedido ou, se não couber, grupos de meio pedido comparados dois a dois. */
export const pairsOf = <T,>(groups: readonly T[]): [T, T][] => groups.flatMap((a, i) => groups.slice(i + 1).map((b): [T, T] => [a, b]))
export const unifyHalf = (room: number, count: number) => ({ room: Math.floor(room / 2), count: Math.floor(count / 2) })
function unifyCalls(members: number, budget: { facts: number; count: number }): number {
    const chars = members * MEMBER_CHARS
    if (chars <= budget.facts && members <= budget.count) return 1
    const half = unifyHalf(budget.facts, budget.count)
    const groups = Math.max(2, Math.ceil(chars / half.room), Math.ceil(members / half.count))
    return pairsOf(Array.from({ length: groups })).length
}

export interface CallPlan {
    parts: number
    /** Pedidos por etapa, sem a conferência do modo Fiel. */
    stages: { survey: number; unify: number; foundation: number; cast: number; outline: number; milestones: number; cover: number }
    total: number
}
export function planCalls({ facts, chars }: ReadingSize, budget: { facts: number; share: number; count: number }, { chapters, faithful, cast }: { chapters: number | null; faithful: boolean; cast: CastSize }): CallPlan {
    const parts = Math.max(1, Math.ceil(chars / budget.facts), Math.ceil(facts / budget.count))
    const split = parts > 1
    const stages = {
        survey: split ? parts + 1 : 0,
        unify: split ? unifyCalls(cast.listed, budget) : 0,
        foundation: 1,
        cast: Math.max(USUAL_CAST_GROUPS, Math.ceil(cast.sheets / 10), Math.ceil(chars / budget.share)),
        outline: 1,
        milestones: Math.ceil((chapters ?? USUAL_CHAPTERS) / 3),
        cover: split ? Math.ceil(parts / 2) : 0,
    }
    // No modo Fiel, cada resposta passa por mais um pedido, que a confere com as fontes.
    return { parts, stages, total: Object.values(stages).reduce((sum, count) => sum + count, 0) * (faithful ? 2 : 1) }
}

/** Pedidos que resumem o que não cabe em `room`; zero quando cabe. */
export const condenseCalls = ({ facts, chars }: ReadingSize, room: number, budget: { share: number; count: number }) => (chars <= room ? 0 : Math.max(Math.ceil(chars / budget.share), Math.ceil(facts / budget.count)))

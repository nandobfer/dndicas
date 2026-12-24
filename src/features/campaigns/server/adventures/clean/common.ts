import type { Model } from "mongoose"

/**
 * Limpeza de uma cópia de preparação (DND-146). Cada função recebe o documento da origem, ainda com os ids dela, e devolve o que vai ao
 * destino, ou `null` quando ele fica de fora. A troca de ids vem depois, num passo só. Módulos puros: nada aqui lê ou grava no banco.
 */
export interface CleanContext {
    ownerId: string
    /** O mestre como participante da origem, que a troca de ids leva ao do destino. */
    masterId: string
    /** Servidor que cuida das filas do destino. */
    instance: string
    now: number
    /** O item vai junto ou já está no destino. O que não vai perde o vínculo e, no texto, vira só o nome. */
    has(id: string | null | undefined): boolean
    /** É da origem e não vai: não pode sobrar em lugar nenhum. O que não é da campanha, como uma magia do catálogo, não conta. */
    foreign(id: string): boolean
}

export type DocOf<M> = M extends Model<infer T> ? T : never

export const kept = (id: string | null | undefined, ctx: CleanContext): string | null => (id && ctx.has(id) ? id : null)
export const keptIn = (ids: readonly string[] | null | undefined, ctx: CleanContext): string[] => (ids ?? []).filter((id) => ctx.has(id))

/** O mesmo objeto sem os campos dados: ausente, e não vazio, para que o destino pareça recém-criado. */
export function without<T extends object, K extends keyof T>(doc: T, ...keys: K[]): Omit<T, K> {
    const rest = { ...doc }
    for (const key of keys) delete rest[key]
    return rest
}

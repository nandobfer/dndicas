export interface ReadinessCharacter {
    id: string
    name: string
    level: number | null
}
export interface ReadinessMember {
    memberId: string
    ready: boolean
    /** Fichas na mesa: só para o mestre. */
    characters?: ReadinessCharacter[]
}
/** Prontidão do grupo (DND-171). Só jogadores: o mestre inicia quando quiser. */
export interface ReadinessDto {
    members: ReadinessMember[]
    /** O próprio jogador; nulo para o mestre. */
    me: { memberId: string; ready: boolean; characters: ReadinessCharacter[]; /** Preparados livres agora; nulo: o mestre não oferece. */ pregens: number | null } | null
}

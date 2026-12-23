import type { Point } from "../maps/geometry"
import type { Difficulty, InitiativeMode, OutcomeKind, Side, Terrain } from "./constants"
import type { Area, WaveInput } from "./schema"

/** O que o mestre decidiu sobre uma criatura. Quem não está aqui segue o padrão do Elenco. */
export interface UnitPlan {
    key: string
    /** Nome guardado: continua legível se o participante sair do roteiro. */
    name: string
    out: boolean
    waveId: string | null
    side: Side | null
    /** Nulo: como está no Elenco. */
    hidden: boolean | null
    position: Point | null
}
export interface PartyPlan {
    characterId: string
    out: boolean
    position: Point | null
}
export interface Wave extends WaveInput {
    appliedAt: Date | null
}
export interface Outcome {
    kind: OutcomeKind
    note: string
    at: Date
}
export interface Started {
    /** Combate em que este encontro entrou. */
    combat: string
    /** O combate já estava aberto: este encontro só entrou nele e não pode encerrá-lo. */
    joined: boolean
    /** Fichas que já foram para a mesa. As outras do plano continuam reservadas: publicar a cena não as mostra. */
    npcIds: string[]
    /** Destas, as que já ficaram à vista na mesa alguma vez, mesmo que o token tenha sido escondido ou removido depois. */
    seen: string[]
    /** Cenas em que este encontro já entrou. */
    scenes: string[]
    at: Date
}
/** Resposta de um pedido já atendido: repetir devolve a mesma. */
export interface RunResult {
    created: number
    published: number
    reused: number
    combatants: number
}
export interface Run {
    operation: string
    kind: "start" | "wave" | "reveal"
    result: RunResult
}

export interface EncounterPlan {
    target: Difficulty
    terrain: Terrain
    initiative: InitiativeMode
    sceneId: string | null
    /** Mapa em que as posições foram conferidas. */
    mapKey: string | null
    units: UnitPlan[]
    party: PartyPlan[]
    areas: Area[]
    waves: Wave[]
}

/** Uma criatura do encontro, já com a ficha lida. */
export interface Unit {
    key: string
    /** Participante do Elenco. */
    castId: string
    slot: number
    name: string
    npcId: string | null
    /** Ainda está no roteiro. */
    listed: boolean
    out: boolean
    waveId: string | null
    side: Side
    hidden: boolean
    position: Point | null
    /** Lado do token, em casas. */
    size: number
    /** Criatura de origem: iguais rolam a iniciativa juntas. */
    kin: string
    cr: string | null
    xp: number | null
    hp: { current: number; max: number } | null
    conditions: string[]
    /** Fonte de luz acesa no token que já existe. */
    lit: boolean
    /** Token na mesa publicada; `draftId`, só na preparação da cena. */
    tokenId: string | null
    draftId: string | null
    /** Oculto agora na mesa. */
    veiled: boolean
    /** Está em outro andar da mesa: não ganha um segundo token. */
    elsewhere: boolean
}
export interface Hero {
    characterId: string
    name: string
    owner: string | null
    level: number | null
    out: boolean
    hp: { current: number; max: number } | null
    exhaustion: number
    conditions: string[]
    position: Point | null
    /** Lado do token, em casas. */
    size: number
    tokenId: string | null
    draftId: string | null
    /** Está em outro andar da mesa: não é trazido. */
    elsewhere: boolean
}

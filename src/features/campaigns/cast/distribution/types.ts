import type { Point } from "../../maps/geometry"
import type { Note, Presence, Reason, Situation } from "./constants"

/** Um participante, numa vaga, numa cena do roteiro. */
export interface Occurrence {
    /** `<participante>:<vaga>:<cena do roteiro>`: não muda se a ficha ou o mapa forem trocados. */
    key: string
    castId: string
    slot: number
    name: string
    npcId: string | null
    /** Lado do token, em casas. */
    side: number
    hidden: boolean
    /** Cena do roteiro; nula, o trecho é da sessão inteira. */
    placeId: string | null
    /** Cena da mesa em que o token entra. */
    sceneId: string | null
    /** Encontro que decide por ele nesta cena. */
    encounterId: string | null
    waveId: string | null
    /** Marcada no encontro. `checked`: conferida no mapa de agora. */
    mark: { position: Point; checked: boolean } | null
    /** Entrada do reforço dele. */
    entry: Point | null
    /** Tem trecho próprio nesta cena. */
    speaks: boolean
    /** Não dá para distribuir, e por quê. */
    held: { situation: Situation; reason: Reason } | null
}

/** Como o token ficou quando nós o gravamos. Diferente disso, o mestre mexeu. */
export interface Placed {
    sceneId: string
    tokenId: string
    npcId: string
    imprint: string
    /** Proposta que decidiu esta posição. */
    proposal: string | null
}
export interface Proposal {
    /** O pedido que a gerou: outro pedido, outra resposta; a mesma resposta reaproveitada mantém o id. */
    id: string
    /** Roteiro, mapa e paredes que a IA leu. Diferentes dos de agora, ela não decide mais nada. */
    basis: string
    /** Cena da mesa analisada: em outra, não vale. */
    sceneId: string
    presence: Presence
    position: Point | null
    hidden: boolean
    reason: string
    sure: boolean
}
/** O que se guarda de uma ocorrência entre uma distribuição e outra. */
export interface OccurrenceRecord {
    key: string
    /** Escolha do mestre: vale mais que o roteiro e que a IA. */
    decision: "in" | "out" | null
    proposal: Proposal | null
    placed: Placed[]
    /** Tokens que o mestre ajustou e ficaram num mapa anterior, até ele decidir. */
    left: Placed[]
}
export const emptyRecord = (key: string): OccurrenceRecord => ({ key, decision: null, proposal: null, placed: [], left: [] })

export interface Outcome {
    key: string
    situation: Situation
    reason: Reason | null
    notes: Note[]
    tokenId: string | null
}

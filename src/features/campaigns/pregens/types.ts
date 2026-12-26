import type { PregenFailure, PregenPart, PregenRole, PregenState } from "./constants"
import type { HolderBrief, MasterBrief, PublicBrief } from "./schema"

/**
 * O que acompanha a ficha de um personagem (DND-170), separado por quem lê: `public`, todos os que veem a ficha; `holder`, o mestre e
 * quem joga com ele; `master`, só o mestre. A cópia do jogador nunca tem `master`.
 */
export interface PregenBrief {
    public?: PublicBrief
    holder?: HolderBrief
    master?: MasterBrief
}

export interface PregenRef {
    id: string
    name: string
}
/** O que o grupo decide para cada um antes da ficha. `secret` nunca chega a um pedido que escreve texto público. */
export interface PregenConcept {
    name: string
    concept: string
    role: PregenRole
    race: PregenRef
    class: PregenRef
    origin: PregenRef
    hook: string
    relations: { name: string; text: string }[]
    secret: string
}

export interface PregenPartState {
    state: PregenState
    failure: PregenFailure | null
    /** Por que a ficha foi recusada, em pt-BR. */
    problems?: string[]
    /** Muda quando o mestre pede outra versão: a resposta paga vale só na mesma rodada. */
    round: number
    guidance: string
    /** Marca do que a IA escreveu: se o conteúdo de agora difere, o mestre mexeu. */
    written?: string
    /** Marca do que havia quando a parte foi pedida. */
    seen?: string
    at?: number
}
export type PregenParts = Record<PregenPart, PregenPartState>
export interface PregenAsked {
    part: PregenPart | "group" | "concept"
    round: number
    calls: number
}

/** O que a IA leu para o lote. `public` é o que os jogadores já podem saber. */
export interface PregenContext {
    public: string
    story: string
    arcs: string
    chapters: string
    happened: string
    now: string
    records: string
    party: string
    bank: string
    /** Do banco, só os que os jogadores já veem. */
    offered: string
    experience: string
}

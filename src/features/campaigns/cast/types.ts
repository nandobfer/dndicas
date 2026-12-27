import type { PrepBlockKind } from "../session-prep/constants"
import type { PrepRef } from "../session-prep/schema"
import type { SourceRef } from "../structure/types"
import type { CastOrigin, ImageFailure, ImageKind, PartState, SheetFailure } from "./constants"

/** Onde o roteiro cita o participante. `rowId` nulo: o próprio trecho é ele. */
export interface CastPlace {
    blockId: string
    rowId: string | null
    sceneId: string | null
    kind: Extract<PrepBlockKind, "npc" | "encounter">
}

/** O que o roteiro diz de alguém, antes de qualquer escolha do mestre. */
export interface CastSeed {
    /** `entry:<registro>`, `name:<nome>` ou `row:<linha do encontro>`. */
    key: string
    name: string
    ref: PrepRef | null
    count: number
    /** Alguém único da história: vira registro no mundo. Grupo e figurante, não. */
    person: boolean
    /** Registros de homônimos do roteiro: a linha que só diz o nome pode ser qualquer um deles. */
    among: string[]
    places: CastPlace[]
}

/** De onde sai a ficha. `id` é a criatura do catálogo. */
export type SheetChoice = { kind: "linked"; npcId: string } | { kind: "catalog" | "variant"; id: string } | { kind: "ai" }

export interface CastDoubt {
    /** Registros que podem ser esta pessoa. */
    entries: string[]
    /** Criaturas do catálogo com esse nome. */
    creatures: string[]
}

/** Uma ficha do participante. `gone`: o mestre removeu a ficha; não volta sozinha. */
export interface CastSlot {
    n: number
    attempt: number
    npcId: string | null
    state: "pending" | "ready" | "gone"
    /** Retrato que o elenco pôs na ficha. Se o dela já é outro, o mestre trocou e ele fica. */
    pictured: { attempt: number; key: string } | null
    /** Revisão da ficha depois da última gravação do elenco: acima dela, o mestre mexeu. */
    base: number
}
/** Pedidos de ficha que saíram para a IA numa rodada, com ou sem resposta. */
export interface CastAsked {
    round: number
    calls: number
}

/** Uma conta que não fecha na ficha. `written`: o que ela informa; `computed`: o que os outros números dela dão. */
export interface SheetIssue {
    kind: "life" | "formula" | "bonus" | "attack"
    field: string
    /** Nome do ataque. */
    label: string | null
    written: number | null
    computed: number | null
}
/** A correção automática desta ficha. `allowed`: o mestre viu a estimativa que a inclui; `asked`: rodada em que o pedido saiu; `tried`: já houve uma tentativa, e outra só com novo pedido dele; `done`: a fórmula certa entrou nas fichas prontas. */
export interface CastFix {
    allowed: boolean
    asked?: number
    tried?: boolean
    done?: boolean
}

/** De onde saiu cada parte da ficha escrita. */
export interface CastTrace {
    /** Campo da ficha; nas listas (ações, habilidades), com o nome do item. */
    field: string
    label: string | null
    origin: CastOrigin
    sources: SourceRef[]
}

export interface CastWork<F> {
    state: PartState
    failure: F | null
}
export interface CastSheet extends CastWork<SheetFailure> {
    choice: SheetChoice | null
    /** Pedido do mestre à IA. */
    guidance: string
    /** `rewrite`: refazer uma ficha que já existe; `fix`: acertar só o que não fecha nela. */
    task: "create" | "rewrite" | "fix" | null
}
export interface CastImage extends CastWork<ImageFailure> {
    kind: ImageKind
    /** Escolha do mestre: a sugestão não muda mais. */
    chosen: boolean
    /** Arquivo da biblioteca ou anexo do registro. */
    assetId: string | null
    prompt: string
    /** Troca a cada pedido do mestre: a operação paga é uma por tentativa. */
    attempt: number
}
export interface CastToken {
    /** Nulo: o nome da ficha. Os jogadores veem o nome do token. */
    name: string | null
    /** Nulo: pelo tamanho da criatura. */
    side: number | null
    hidden: boolean
}
export interface CastControl {
    memberId: string | null
    permissions: { read: boolean; edit: boolean; move: boolean }
}

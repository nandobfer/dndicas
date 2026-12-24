import type { FactSource } from "../divergence/types"
import type { PlanContent, PlanNode } from "../plan/types"
import type { PrepBlock } from "../session-prep/types"
import type { Hold, TargetKind } from "./constants"
import type { Subject } from "./patch"

/** O que um ajuste pode alcançar (DND-134). Módulo puro. */

/** O que a mesa já fez e o que está mostrando: nada disso muda por aqui. */
export interface Table {
    /** Cenas marcadas como concluídas em qualquer partida. */
    done: ReadonlySet<string>
    /** Cenas que o mestre pulou: não aconteceram e não precisam de ajuste. */
    skipped: ReadonlySet<string>
    /** Cenas adiadas na última partida que falou delas. */
    postponed: ReadonlySet<string>
    /** Sessões que já têm partida: o texto geral delas já foi usado. */
    started: ReadonlySet<string>
    /** Pistas entregues no Escudo. */
    found: ReadonlySet<string>
    /** Cena em jogo na partida aberta. */
    current: string | null
    /** Cenas da mesa publicadas, em qualquer andar. */
    published: ReadonlySet<string>
    /** Encontros que já foram para a mesa. */
    fighting: ReadonlySet<string>
}
export interface Board {
    content: PlanContent
    /** Trechos de roteiro da campanha toda, inclusive os que o mestre tirou. */
    blocks: readonly PrepBlock[]
    /** Entradas do diário que contam algo acontecido. */
    lived: ReadonlySet<string>
    table: Table
    /** Partes de capítulo que o mestre travou. */
    locked: ReadonlySet<string>
    /** Itens do plano cujo texto ainda é o que a IA escreveu. */
    machine: ReadonlySet<string>
    protected: ReadonlySet<string>
}

/** Um pedaço da preparação que se ajusta sozinho: um item do plano, um trecho de capítulo ou um do roteiro. */
export interface Target {
    id: string
    kind: TargetKind
    subject: Subject
    title: string
    /** Item do plano onde está; para um item, ele mesmo. */
    nodeId: string
    /** Cena em que está ou que ele é. */
    scene: PlanNode | null
    /** Sessão ou capítulo que o mestre abriria para revisar. */
    placeId: string
    hold: Hold | null
    /** Escrito ou mudado pelo mestre: só entra se ele aceitar um a um. */
    mine: boolean
    archivable: boolean
}

/** Por que um item pede revisão. `mark` muda quando o fato muda: o que o mestre decidiu sobre a versão anterior deixa de valer. */
export interface Cause {
    key: string
    mark: string
    /** Do fato ao item, em ordem. */
    how: string
}
export interface CauseInfo {
    key: string
    mark: string
    title: string
    cause: string
    effect: string
    /** O que a sessão registrou, para quem confere. */
    facts: { title: string; text: string; night: string }[]
    sources: FactSource[]
    /** Pedido do mestre, e não algo que aconteceu (DND-143). */
    request?: RequestInfo
}
export interface RequestInfo {
    id: string
    from: "check" | "simulation"
    /** O ajuste que ele confirmou. */
    text: string
    /** O que o justificava mudou depois do pedido. */
    aged: boolean
}
export interface Affects {
    /** Causas de cada item que se pode ajustar. */
    causes: ReadonlyMap<string, Cause[]>
    info: ReadonlyMap<string, CauseInfo>
    /** Só sugeridos: recebem o contexto quando forem preparados. */
    context: { id: string; title: string; placeId: string }[]
}

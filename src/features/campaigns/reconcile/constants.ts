import type { StructureFailure } from "../structure/constants"

/** Ajustes da preparação futura a partir do que a mesa jogou (DND-134). Só do mestre. Módulo puro. */

/** `node`: item do plano; `brief`: trecho de um capítulo preparado; `script`: trecho do roteiro de uma sessão. */
export const TARGET_KINDS = ["node", "brief", "script"] as const
export type TargetKind = (typeof TARGET_KINDS)[number]

/** Por que o item não pode mudar agora. `fighting`, `live` e `played` são da mesa; os outros dois, escolha do mestre. */
export const HOLDS = ["played", "live", "fighting", "locked", "protected"] as const
export type Hold = (typeof HOLDS)[number]
export const HOLD_LABELS: Record<Hold, string> = {
    played: "Já foi jogado",
    live: "Está na mesa agora",
    fighting: "O encontro já começou",
    locked: "Travado por você",
    protected: "Protegido por você",
}

/** `keep`: a IA leu e não vê o que mudar. `none`: ela não trouxe nada que desse para usar. */
export const RECONCILE_ACTIONS = ["adapt", "keep", "archive", "none"] as const
export type ReconcileAction = (typeof RECONCILE_ACTIONS)[number]
export const RECONCILE_ACTION_LABELS: Record<ReconcileAction, string> = { adapt: "Adaptar", keep: "Manter como está", archive: "Arquivar", none: "Sem proposta" }

/** `applied`: entrou numa aplicação; volta a `open` se ela for desfeita. */
export const ITEM_STATES = ["open", "accepted", "rejected", "applied"] as const
export type ItemState = (typeof ITEM_STATES)[number]

export const RECONCILE_RUN_STATES = ["idle", "running", "ready", "failed"] as const
export type ReconcileRunState = (typeof RECONCILE_RUN_STATES)[number]

export const RECONCILE_LIMITS = {
    /** Itens lidos numa rodada; o restante aparece como não analisado. */
    items: 60,
    places: 40,
    guidance: 1000,
    reason: 600,
    /** Aplicações mostradas no histórico. Todas continuam guardadas. */
    history: 20,
    shelf: 60,
} as const

const RETRY = "Tente de novo: o que já ficou pronto é aproveitado."
export const RECONCILE_FAILURES: Record<StructureFailure, string> = {
    unavailable: "O Estruturador de campanhas está desligado ou sem conexão. Nada mudou na preparação.",
    provider: `O serviço de IA falhou. ${RETRY}`,
    timeout: `A IA demorou demais. ${RETRY}`,
    length: "A resposta da IA veio cortada, mesmo com o pedido no menor tamanho. Tente de novo.",
    size: "Há informação demais para o modelo do Estruturador de campanhas ler de uma vez. Peça a quem administra o Dndicas para escolher um modelo com contexto maior.",
    invalid: "A IA respondeu de um jeito que não dá para usar. Tente de novo.",
    interrupted: "A resposta da IA se perdeu no caminho. O pedido pode ter sido cobrado, e tentar de novo pode gerar outra cobrança.",
    access: "Os ajustes pararam porque a campanha foi arquivada ou o acesso mudou.",
    empty: "Não há nada para ajustar neste escopo.",
    internal: "Algo deu errado. Tente de novo.",
}

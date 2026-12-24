import type { OpexFocusItem } from "./focus"

/**
 * Pedido pronto para o Agente Opex, vindo de outra parte da tela (ex.: "Improvisar" numa cena do Escudo). O botão flutuante atende: abre o
 * chat que já existe e envia o texto na conversa aberta.
 */
const COMPOSE_EVENT = "opex:compose"

export interface OpexComposeRequest {
    text: string
    /** Campanha de onde saiu o pedido: só vai ao agente com ela aberta. */
    campaignId: string
    /** Vai com a mensagem mesmo que a pessoa tenha tirado a etiqueta do campo: foi daqui que ela pediu. */
    focus: readonly OpexFocusItem[]
}

/** De onde veio um texto que voltou ao campo: enviar de novo exige a mesma campanha. */
export type OpexTextOrigin = Pick<OpexComposeRequest, "campaignId" | "focus">
/** O que está escrito no campo, com a origem do que não foi digitado ali. */
export interface OpexDraftText {
    text: string
    origins: readonly OpexTextOrigin[]
}

/** `true` = o chat abriu com o pedido. */
export function requestOpexCompose(request: OpexComposeRequest): boolean {
    return !window.dispatchEvent(new CustomEvent<OpexComposeRequest>(COMPOSE_EVENT, { detail: request, cancelable: true }))
}

/** Assina os pedidos; quem assina sempre atende. Devolve o cancelamento. */
export function onOpexCompose(listener: (request: OpexComposeRequest) => void): () => void {
    const handler = (event: Event) => {
        event.preventDefault()
        listener((event as CustomEvent<OpexComposeRequest>).detail)
    }
    window.addEventListener(COMPOSE_EVENT, handler)
    return () => window.removeEventListener(COMPOSE_EVENT, handler)
}

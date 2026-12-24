import type { OpexFocusItem } from "./focus"

/**
 * Pedido pronto para o Agente Opex, vindo de outra parte da tela (ex.: "Improvisar" numa cena do Escudo). O botão flutuante atende: abre o
 * chat que já existe e envia o texto na conversa aberta.
 */
const COMPOSE_EVENT = "opex:compose"

export interface OpexComposeRequest {
    text: string
    /** Vai com a mensagem mesmo que a pessoa tenha tirado a etiqueta do campo: foi daqui que ela pediu. */
    focus: readonly OpexFocusItem[]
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

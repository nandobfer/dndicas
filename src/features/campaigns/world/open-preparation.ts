/**
 * Pedido para abrir um registro na preparação, vindo do diário. Na mesa, a janela da preparação atende sem tirar o mestre
 * do jogo; sem ninguém para atender, quem pediu navega (mesmo padrão de `journal/open-journal.ts`).
 */
const OPEN_PREPARATION_EVENT = "campaigns:open-preparation"

export interface OpenPreparationRequest {
    campaignId: string
    recordId: string
}

/** `true` = alguém abriu a janela da preparação. */
export function requestOpenPreparation(request: OpenPreparationRequest): boolean {
    return !window.dispatchEvent(new CustomEvent<OpenPreparationRequest>(OPEN_PREPARATION_EVENT, { detail: request, cancelable: true }))
}

/** Assina os pedidos; o ouvinte devolve `true` quando atendeu. Devolve o cancelamento. */
export function onOpenPreparation(listener: (request: OpenPreparationRequest) => boolean | void): () => void {
    const handler = (event: Event) => {
        if (!event.defaultPrevented && listener((event as CustomEvent<OpenPreparationRequest>).detail)) event.preventDefault()
    }
    window.addEventListener(OPEN_PREPARATION_EVENT, handler)
    return () => window.removeEventListener(OPEN_PREPARATION_EVENT, handler)
}

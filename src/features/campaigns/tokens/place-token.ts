import type { Origin } from "./schema"

/** Pedido para posicionar um token na mesa aberta, vindo de fora dela (biblioteca, diário, mundo). */
const PLACE_TOKEN_EVENT = "campaign-place"
const PLACING_EVENT = "campaigns:token-placing"

export interface PlaceTokenRequest {
    campaignId: string
    origin: Origin
    image?: string
}

/** `true` = a mesa entrou no modo de posicionar; `false` = não há cena pronta para receber o token. */
export function requestPlaceToken({ campaignId, origin, image }: PlaceTokenRequest): boolean {
    const accepted = !window.dispatchEvent(new CustomEvent(PLACE_TOKEN_EVENT, { detail: { id: campaignId, origin, image }, cancelable: true }))
    if (accepted) window.dispatchEvent(new CustomEvent(PLACING_EVENT, { detail: campaignId }))
    return accepted
}

/** Avisa as janelas por cima da mesa que é hora de sair da frente. Devolve o cancelamento. */
export function onTokenPlacing(campaignId: string, listener: () => void): () => void {
    const handler = (event: Event) => {
        if ((event as CustomEvent<string>).detail === campaignId) listener()
    }
    window.addEventListener(PLACING_EVENT, handler)
    return () => window.removeEventListener(PLACING_EVENT, handler)
}

/** Durante o arraste de um token, as janelas sobre a mesa somem da frente (`data-token-drag` em `globals.css`) e voltam ao soltar. */
export function revealTableWhileDragging() {
    if (!document.querySelector("[data-campaign-table]")) return
    const root = document.documentElement
    const end = () => {
        clearTimeout(timer)
        delete root.dataset.tokenDrag
        window.removeEventListener("dragend", end, true)
    }
    // Só depois que o navegador fotografou o elemento arrastado.
    const timer = setTimeout(() => (root.dataset.tokenDrag = "true"), 0)
    window.addEventListener("dragend", end, true)
}

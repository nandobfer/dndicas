/** Pedido para abrir uma sessão no Escudo do Mestre (DND-131), no padrão de `world/open-preparation.ts`. Só a mesa atende. */
const OPEN_SHIELD_EVENT = "campaigns:open-shield"

export interface OpenShieldRequest {
    campaignId: string
    sessionId: string
}
export const requestOpenShield = (request: OpenShieldRequest): boolean => !window.dispatchEvent(new CustomEvent<OpenShieldRequest>(OPEN_SHIELD_EVENT, { detail: request, cancelable: true }))

export function onOpenShield(listener: (request: OpenShieldRequest) => boolean): () => void {
    const handler = (event: Event) => {
        if (!event.defaultPrevented && listener((event as CustomEvent<OpenShieldRequest>).detail)) event.preventDefault()
    }
    window.addEventListener(OPEN_SHIELD_EVENT, handler)
    return () => window.removeEventListener(OPEN_SHIELD_EVENT, handler)
}

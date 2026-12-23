/** Pedido para abrir a janela de Combate de outra janela da mesa (DND-131). Só abre: iniciar continua sendo o comando de lá. */
const OPEN_COMBAT_EVENT = "campaigns:open-combat"

export const requestOpenCombat = (campaignId: string): boolean => !window.dispatchEvent(new CustomEvent(OPEN_COMBAT_EVENT, { detail: { campaignId }, cancelable: true }))

export function onOpenCombat(campaignId: string, open: () => void): () => void {
    const handler = (event: Event) => {
        if (event.defaultPrevented || (event as CustomEvent<{ campaignId: string }>).detail.campaignId !== campaignId) return
        event.preventDefault()
        open()
    }
    window.addEventListener(OPEN_COMBAT_EVENT, handler)
    return () => window.removeEventListener(OPEN_COMBAT_EVENT, handler)
}

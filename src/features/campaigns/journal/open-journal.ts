import type { CampaignJournalTarget } from "./links"

/**
 * Pedido para abrir o diário num item, vindo de fora dele (ex.: link numa resposta do Agente Opex). O botão "Diário" do
 * lobby ou da mesa atende na própria janela, sem tirar a pessoa da mesa; sem ninguém para atender, quem pediu navega.
 */
const OPEN_JOURNAL_EVENT = "campaigns:open-journal"

export interface OpenJournalRequest {
    campaignId: string
    target: CampaignJournalTarget
}

/** `true` = alguém abriu a janela do diário. */
export function requestOpenCampaignJournal(request: OpenJournalRequest): boolean {
    return !window.dispatchEvent(new CustomEvent<OpenJournalRequest>(OPEN_JOURNAL_EVENT, { detail: request, cancelable: true }))
}

/** Assina os pedidos; o ouvinte devolve `true` quando atendeu. Devolve o cancelamento. */
export function onOpenCampaignJournal(listener: (request: OpenJournalRequest, handled: boolean) => boolean | void): () => void {
    const handler = (event: Event) => {
        if (listener((event as CustomEvent<OpenJournalRequest>).detail, event.defaultPrevented)) event.preventDefault()
    }
    window.addEventListener(OPEN_JOURNAL_EVENT, handler)
    return () => window.removeEventListener(OPEN_JOURNAL_EVENT, handler)
}

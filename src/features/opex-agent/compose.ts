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

/** O que está escrito no campo. Texto preso a uma campanha só aparece, e só sai, com ela aberta. */
export interface OpexDraftText {
    /** Digitado no campo, sem campanha de origem. */
    free: string
    bound: Readonly<Record<string, { text: string; focus: readonly OpexFocusItem[] }>>
}

export const EMPTY_OPEX_DRAFT: OpexDraftText = { free: "", bound: {} }

const boundTo = (draft: OpexDraftText, campaignId: string | null) => (campaignId ? draft.bound[campaignId] : undefined)
const joinTexts = (...texts: string[]) => texts.map((text) => text.trim()).filter(Boolean).join("\n\n")

/** O que o campo mostra com esta campanha aberta. */
export function draftIn(draft: OpexDraftText, campaignId: string | null): { text: string; focus: readonly OpexFocusItem[] } {
    return boundTo(draft, campaignId) ?? { text: draft.free, focus: [] }
}

/** Há texto esperando em outra campanha? */
export const draftWaitsElsewhere = (draft: OpexDraftText, campaignId: string | null) => Object.keys(draft.bound).some((id) => id !== campaignId)

/** Troca o texto do campo. Apagar tudo solta o campo da campanha de onde o texto veio, sem mexer nas outras. */
export function editDraft(draft: OpexDraftText, campaignId: string | null, text: string): OpexDraftText {
    const current = boundTo(draft, campaignId)
    if (!campaignId || !current) return { ...draft, free: text }
    if (text.trim()) return { ...draft, bound: { ...draft.bound, [campaignId]: { ...current, text } } }
    return { ...draft, bound: Object.fromEntries(Object.entries(draft.bound).filter(([id]) => id !== campaignId)) }
}

/** Devolve um texto ao campo da campanha dele, sem apagar o que a pessoa já tinha escrito. */
export function restoreDraft(draft: OpexDraftText, campaignId: string | null, text: string, origin: OpexTextOrigin | null): OpexDraftText {
    if (!origin) return { ...draft, free: joinTexts(draft.free, text) }
    const current = draft.bound[origin.campaignId]
    // O que está no campo agora se junta ao texto e passa a ser da campanha também.
    const taken = !current && origin.campaignId === campaignId
    const before = current?.text ?? (taken ? draft.free : "")
    return {
        free: taken ? "" : draft.free,
        bound: { ...draft.bound, [origin.campaignId]: { text: joinTexts(before, text), focus: [...(current?.focus ?? []), ...origin.focus] } },
    }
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

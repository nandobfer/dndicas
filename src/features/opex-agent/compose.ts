import { requestText, type TimeRequest } from "@/features/campaigns/improvisation/time"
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
    /** Pedido de tempo do Escudo (DND-176): segue com a mensagem, inclusive ao tentar de novo. */
    time?: TimeRequest
}

/** De onde veio um texto que voltou ao campo: enviar de novo exige a mesma campanha. */
export type OpexTextOrigin = Pick<OpexComposeRequest, "campaignId" | "focus" | "time">

interface DraftEntry {
    text: string
    /** Foco dos pedidos que voltaram ao campo. */
    focus: readonly OpexFocusItem[]
    time?: TimeRequest
}

/** O que está escrito no campo, separado pela campanha aberta ao escrever (ou fora de campanha): só aparece, e só sai, no mesmo lugar. */
export type OpexDraftText = Readonly<Record<string, DraftEntry>>

const OUTSIDE = "outside"
const EMPTY_ENTRY: DraftEntry = { text: "", focus: [] }

/** O que o campo mostra com esta campanha aberta. */
export const draftIn = (draft: OpexDraftText, campaignId: string | null): DraftEntry => draft[campaignId ?? OUTSIDE] ?? EMPTY_ENTRY

/** Há texto esperando em outro lugar? */
export const draftWaitsElsewhere = (draft: OpexDraftText, campaignId: string | null) => Object.entries(draft).some(([place, entry]) => place !== (campaignId ?? OUTSIDE) && entry.text.trim() !== "")

/** O pedido de tempo só segue com o texto que o escreveu: mudou a frase, vale o que a pessoa escreveu. */
const timeIn = (text: string, time: TimeRequest | undefined) => (time && text.includes(requestText(time)) ? { time } : {})

/** Troca o texto do campo, sem mexer nos outros lugares. Apagar tudo solta também o foco dos pedidos. */
export function editDraft(draft: OpexDraftText, campaignId: string | null, text: string): OpexDraftText {
    const { focus, time } = draftIn(draft, campaignId)
    return { ...draft, [campaignId ?? OUTSIDE]: { text, focus: text.trim() ? focus : [], ...timeIn(text, time) } }
}

/** Devolve um texto ao lugar de onde ele saiu, sem apagar o que a pessoa já tinha escrito lá. */
export function restoreDraft(draft: OpexDraftText, text: string, origin: OpexTextOrigin | null): OpexDraftText {
    const now = draftIn(draft, origin?.campaignId ?? null)
    const joined = [now.text.trim(), text].filter(Boolean).join("\n\n")
    return { ...draft, [origin?.campaignId ?? OUTSIDE]: { text: joined, focus: [...now.focus, ...(origin?.focus ?? [])], ...timeIn(joined, origin?.time ?? now.time) } }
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

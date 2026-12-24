import type { MaterialCategory } from "../materials/constants"
import { STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Reconstrução do histórico (DND-145): o que já aconteceu numa campanha em andamento. Tudo é proposta até o mestre aprovar. */

export const HISTORY_KINDS = ["session", "event", "entity", "contradiction", "point", "next"] as const
export type HistoryKind = (typeof HISTORY_KINDS)[number]
export const HISTORY_KIND_LABELS: Record<HistoryKind, string> = {
    session: "Sessão",
    event: "Acontecimento",
    entity: "Quem é quem",
    contradiction: "Contradição",
    point: "Ponto atual",
    next: "Próxima preparação",
}

/** `known`: a campanha já tinha isto registrado, e nada é proposto. `later`: o mestre deixou para depois. */
export const HISTORY_STATUSES = ["pending", "later", "approved", "rejected", "known"] as const
export type HistoryStatus = (typeof HISTORY_STATUSES)[number]
export const HISTORY_STATUS_LABELS: Record<HistoryStatus, string> = { pending: "Para revisar", later: "Para depois", approved: "Aprovado", rejected: "Rejeitado", known: "Já registrado" }
export const isOpen = (status: HistoryStatus) => status === "pending" || status === "later"

/** O quanto dá para confiar: dito por uma fonte ou pelo mestre, deduzido a partir de uma fonte, ou sem fonte nenhuma. */
export const HISTORY_CERTAINTIES = ["confirmed", "inferred", "unknown"] as const
export type HistoryCertainty = (typeof HISTORY_CERTAINTIES)[number]
export const HISTORY_CERTAINTY_LABELS: Record<HistoryCertainty, string> = { confirmed: "Confirmado", inferred: "Inferido", unknown: "Desconhecido" }
export const HISTORY_CERTAINTY_HINTS: Record<HistoryCertainty, string> = {
    confirmed: "Uma fonte diz isto, ou você confirmou.",
    inferred: "Há uma fonte, mas a data, a identidade ou a ordem foi deduzida.",
    unknown: "Nenhuma das suas fontes diz isto.",
}
/** Começo do texto do que o mestre aprova sem ter certeza. */
export const UNCERTAIN_PREFIX = "Não confirmado: "

/**
 * `gone`: saiu das fontes, mas o mestre já tinha mexido; `date`: a data da fonte contradiz a ordem; `linked`: o item do plano já conta outro
 * acontecimento; `session`: não é certo em qual sessão foi; `lost-session`: a
 * sessão que o mestre escolheu saiu da proposta; `hidden`: veio de uma nota que o mestre não pode mais ler (só na
 * leitura, nunca gravado).
 */
export const HISTORY_ALERTS = ["gone", "date", "linked", "session", "lost-session", "hidden"] as const
export type HistoryAlert = (typeof HISTORY_ALERTS)[number]
export const HISTORY_ALERT_LABELS: Record<HistoryAlert, string> = {
    gone: "As fontes escolhidas não citam mais isto. O que você mudou foi mantido.",
    date: "A data da fonte não combina com a ordem das sessões. Confira a data e a posição.",
    linked: "O item do plano já está ligado a outro acontecimento e não será trocado.",
    session: "Não é certo em qual sessão isto aconteceu. Confira antes de aprovar.",
    "lost-session": "A sessão que você tinha escolhido saiu da proposta. Diga em qual isto aconteceu.",
    hidden: "Parte disto veio de uma nota que não está mais disponível para você. Atualize o histórico para ler as fontes de novo.",
}

/** Contradição: qual lado vale; `both`: os dois são verdade; `unsure`: ninguém sabe, e os dois entram como não confirmados. */
export const HISTORY_CHOICES = ["a", "b", "both", "unsure"] as const
export type HistoryChoice = (typeof HISTORY_CHOICES)[number]

export const HISTORY_STAGES = ["read", "sessions", "identities", "relate", "future"] as const
export type HistoryStage = (typeof HISTORY_STAGES)[number]
export const HISTORY_STAGE_LABELS: Record<HistoryStage, string> = {
    read: "Lendo as fontes",
    sessions: "Montando as sessões",
    identities: "Reconhecendo quem é quem",
    relate: "Comparando com o plano e o livro",
    future: "Sugerindo a próxima preparação",
}

export const HISTORY_FAILURES: Record<StructureFailure, string> = {
    ...STRUCTURE_FAILURES,
    access: "A leitura parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "As fontes escolhidas não contam nada que já tenha sido jogado. Escolha resumos, notas ou sessões da campanha.",
}

/** O que cada categoria de material conta: o que já foi jogado, ou o livro em que a campanha se baseia. */
const PLAYED: readonly MaterialCategory[] = ["history", "notes", "background"]
export const HISTORY_ROLES = ["history", "book"] as const
export type HistoryRole = (typeof HISTORY_ROLES)[number]
export const roleOf = (category: MaterialCategory): HistoryRole => (PLAYED.includes(category) ? "history" : "book")

/** Tipos que a leitura reconhece como alguém ou algo da campanha. */
export const HISTORY_ENTITIES = ["npc", "character", "faction", "location", "item", "quest"] as const
export type HistoryEntity = (typeof HISTORY_ENTITIES)[number]

export const HISTORY_LIMITS = {
    materials: 60,
    sessions: 200,
    notes: 100,
    title: 140,
    text: 4000,
    reason: 600,
    quote: 300,
    when: 80,
    sources: 12,
    involved: 20,
    pending: 12,
    chapters: 3,
    /** Texto de fatos por pedido, em caracteres. */
    facts: 90_000,
    book: 30_000,
    records: 80,
    batch: 200,
} as const

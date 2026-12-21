/** Tipos, rótulos e códigos da transcrição das sessões gravadas (DND-101). Módulo puro: tela e servidor. */

export const transcriptLabels = {
    queued: "Transcrição na fila",
    running: "Transcrevendo",
    done: "Transcrição concluída",
    partial: "Concluída com falhas",
    failed: "Falha na transcrição",
    disabled: "Transcrição desligada",
    limit: "Limite de transcrição atingido",
} as const
export type TranscriptStatus = keyof typeof transcriptLabels

/** Marcas de incerteza: nada é apagado, a linha só fica marcada. */
export const uncertainLabels = {
    inaudivel: "Trecho inaudível",
    ruido: "Possível ruído ou texto inventado pelo modelo",
    corte: "Fala cortada entre dois trechos",
    eco: "Possível eco de outro microfone",
} as const
export type Uncertain = keyof typeof uncertainLabels

/** Códigos fixos das falhas por trecho (nunca a mensagem do provedor). */
export const failureLabels = {
    timeout: "Tempo-limite esgotado",
    provider: "Falha do provedor de IA",
    invalid: "Resposta inválida do modelo",
    unavailable: "Modelo ou modo indisponível",
    audio: "Não foi possível ler o áudio",
} as const
export type FailureCode = keyof typeof failureLabels

/** Mensagem genérica para quem não administra (regra: motivo técnico só para o dono). */
export const PLAYER_FAILURE_MESSAGE = "Parte da transcrição não pôde ser gerada. O mestre pode tentar de novo."

export type CharacterKind = "narration" | "character" | "npc"
/** Quem foi interpretado (para o dono, com o id da ficha ou do NPC). */
export type CharacterRef = { kind: CharacterKind; id?: string; label: string }
export const NARRATION_LABEL = "Narração"
export const UNKNOWN_CHARACTER_LABEL = "Personagem não identificado"

export type Suggestion = { kind: CharacterKind | "unknown"; id?: string; label: string; confidence: number }

export type TranscriptLine = {
    id: string
    at: number
    end: number
    /** Dono do microfone (ou o falante corrigido pelo mestre). */
    member: string
    /** Faixa (segmento) de onde a fala foi transcrita: o que o ▶ reproduz, mesmo com o falante corrigido. */
    track: string
    text: string
    character: { kind: CharacterKind; label: string; id?: string } | null
    uncertain: Uncertain[]
    edited: boolean
    /** Só para o dono. */
    machineText?: string
    machineMember?: string
    suggestion?: Suggestion | null
    revision?: number
}

export type Transcript = {
    status: TranscriptStatus | "none"
    owner: boolean
    revision: number
    total: number
    done: number
    pending: number
    failed: number
    expired: number
    skipped: number
    /** Faixas ainda sem planejamento. */
    tracks: number
    /** Só para o dono: códigos das falhas e a disponibilidade do agente. */
    failures?: { code: FailureCode; count: number }[]
    agent?: { available: boolean; reason: string | null }
    /** Para os demais: mensagem genérica quando houve falha. */
    message?: string
    /** Personagens e NPCs para corrigir a atribuição (só para o dono). */
    candidates?: CharacterRef[]
}

export type LinesPage = { items: TranscriptLine[]; next: string | null; previous: string | null }
export type SearchHit = { id: string; at: number; excerpt: string }
export type LineHistory = {
    id: string
    at: number
    actor: string
    changes: { field: "text" | "speaker" | "character"; before: string | null; after: string | null }[]
}[]

/** Texto normalizado para a busca: minúsculo e sem acento. */
export function normalizeSearch(text: string) {
    return text
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
}

export function duration(ms: number) {
    const s = Math.round(ms / 1000),
        m = Math.floor(s / 60),
        h = Math.floor(m / 60)
    if (h) return `${h} h ${m % 60} min`
    if (m) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
    return `${s} s`
}

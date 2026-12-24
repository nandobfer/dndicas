import type { JournalEntryKind } from "../journal/constants"
import { SHEET_KINDS, STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Preparação de capítulos (DND-129): um capítulo do plano vira situações, elenco, marcos e sessões. Tudo é proposta até o mestre aplicar. */

/** Ritmo da mesa: quanto o grupo costuma levar para resolver a mesma situação. */
export const CHAPTER_PACES = ["calm", "normal", "intense"] as const
export type ChapterPace = (typeof CHAPTER_PACES)[number]
export const CHAPTER_PACE_LABELS: Record<ChapterPace, string> = { calm: "Calmo", normal: "Normal", intense: "Intenso" }

/** Fichas que a preparação pode criar: as da estruturação e as que só fazem sentido dentro de um capítulo. */
export const CAST_KINDS = [...SHEET_KINDS, "clue", "secret", "encounter"] as const satisfies readonly JournalEntryKind[]
export type CastKind = (typeof CAST_KINDS)[number]
export const CHAPTER_PART_KINDS = ["block", "milestone", ...CAST_KINDS] as const
export type ChapterPartKind = (typeof CHAPTER_PART_KINDS)[number]
export const CHAPTER_PART_LABELS: Record<ChapterPartKind, string> = {
    block: "Trecho do capítulo",
    milestone: "Marco",
    npc: "NPC",
    faction: "Facção",
    location: "Local",
    item: "Item",
    quest: "Missão",
    clue: "Pista",
    secret: "Segredo",
    encounter: "Encontro possível",
}
export const isCast = (kind: string): kind is CastKind => (CAST_KINDS as readonly string[]).includes(kind)

/** `single`: só um caminho leva à descoberta; os demais avisos são os da estruturação. */
export const CHAPTER_ALERTS = ["reference", "gone", "single"] as const
export type ChapterAlert = (typeof CHAPTER_ALERTS)[number]

/** Etapas na ordem em que o mestre as vê. */
export const CHAPTER_STAGES = ["scope", "situations", "cast", "routes", "sessions", "check"] as const
export type ChapterStage = (typeof CHAPTER_STAGES)[number]
export const CHAPTER_STAGE_LABELS: Record<ChapterStage, string> = {
    scope: "Lendo o trecho",
    situations: "Criando as situações",
    cast: "Montando elenco e pistas",
    routes: "Traçando os caminhos",
    sessions: "Sugerindo as sessões",
    check: "Conferindo tudo",
}

export const CHAPTER_FAILURES: Record<StructureFailure, string> = {
    ...STRUCTURE_FAILURES,
    access: "A preparação parou porque a campanha foi arquivada, o capítulo saiu do plano ou o acesso mudou.",
    empty: "Não há nada para preparar neste capítulo. Escreva um resumo dele ou uma orientação.",
}

export const CHAPTER_LIMITS = {
    /** Capítulos preparados de uma vez. */
    batch: 10,
    guidance: 2000,
    /** Trechos de material por capítulo, e páginas em cada um. */
    scopes: 6,
    pages: 60,
    /** Situações, elenco e marcos por pedido: chegando ao máximo, outro pedido traz os que faltam. */
    situations: 10,
    revelations: 8,
    cast: 30,
    milestones: 8,
    /** Fichas novas numa aplicação. */
    sheets: 120,
    /** Formas independentes de chegar a uma descoberta importante. */
    routes: 2,
    sessions: 12,
    minutes: { min: 30, max: 720 },
} as const

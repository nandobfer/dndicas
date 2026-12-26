import type { JournalEntryKind } from "../journal/constants"
import { JOURNAL_LIMITS } from "../journal/constants"
import { STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Desfecho da história (DND-173): concluir, publicar os textos do final ou continuar. Encerrar uma partida e arquivar são outras decisões. */

export const STORY_STATUSES = ["ongoing", "concluded"] as const
export type StoryStatus = (typeof STORY_STATUSES)[number]

/** `campaign`: uma one-shot que vira campanha e continua. */
export const STORY_CHOICES = ["continue", "conclude", "campaign"] as const
export type StoryChoice = (typeof STORY_CHOICES)[number]
export const STORY_CHOICE_LABELS: Record<StoryChoice, string> = {
    continue: "Continua em outra sessão",
    conclude: "A história terminou aqui",
    campaign: "Virar campanha",
}
export const STORY_CHOICE_HINTS: Record<StoryChoice, string> = {
    continue: "Nada termina: o plano, as pendências e os textos do final já escritos ficam como estão.",
    conclude: "Marca a história como concluída e abre a página do final. Não arquiva, não publica nada e dá para voltar atrás.",
    campaign: "A one-shot passa a ser uma campanha e a história continua, com os mesmos personagens, mapas, plano, Diário e gravações.",
}

/** Na ordem em que a página do final e a Recordação os mostram. */
export const CONCLUSION_SECTIONS = ["summary", "consequence", "npc", "moment", "epilogue"] as const
export type ConclusionSection = (typeof CONCLUSION_SECTIONS)[number]
export const CONCLUSION_SECTION_LABELS: Record<ConclusionSection, string> = {
    summary: "Resumo final",
    consequence: "Consequências",
    npc: "Destino dos NPCs",
    moment: "Momentos marcantes",
    epilogue: "Epílogos",
}
export const CONCLUSION_SECTION_HINTS: Record<ConclusionSection, string> = {
    summary: "Como a história terminou, para quem quiser relembrar.",
    consequence: "O que mudou no mundo por causa do grupo.",
    npc: "Que fim levou quem o grupo conheceu. A situação do NPC no Diário não muda sozinha.",
    moment: "As cenas de que o grupo vai se lembrar.",
    epilogue: "O que acontece com cada personagem depois do fim.",
}
/** O tipo da entrada que a publicação cria no Diário. */
export const CONCLUSION_ENTRY_KIND: Record<ConclusionSection, JournalEntryKind> = { summary: "chapter", consequence: "event", npc: "event", moment: "event", epilogue: "event" }

/** `withdrawn`: publicado, e depois a entrada foi excluída no Diário (só na leitura, nunca gravado). */
export const CONCLUSION_ITEM_STATUSES = ["draft", "discarded", "published"] as const
export type ConclusionItemStatus = (typeof CONCLUSION_ITEM_STATUSES)[number]

export const CONCLUSION_RUN_STATES = ["idle", "running", "ready", "failed"] as const
export type ConclusionRunState = (typeof CONCLUSION_RUN_STATES)[number]
export const CONCLUSION_STAGES = ["read", "write"] as const
export type ConclusionStage = (typeof CONCLUSION_STAGES)[number]
export const CONCLUSION_STAGE_LABELS: Record<ConclusionStage, string> = { read: "Lendo o que aconteceu", write: "Escrevendo as sugestões" }

export const CONCLUSION_FAILURES: Record<StructureFailure, string> = {
    ...STRUCTURE_FAILURES,
    access: "A IA parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "O Diário ainda não tem nada marcado como acontecido, nem sessões com resumo ou análise aprovada. Escreva os textos você mesmo ou registre a sessão e tente de novo.",
}

export const CONCLUSION_LIMITS = {
    title: JOURNAL_LIMITS.title,
    body: JOURNAL_LIMITS.body,
    /** Fatos enviados de uma vez para a escrita, em caracteres. Passando disso, os mais antigos ficam de fora, e a tela diz quantos. */
    facts: 90_000,
    /** NPCs oferecidos à IA. */
    npcs: 120,
    /** Textos publicados de uma vez. */
    batch: 60,
    /** Origens citadas por texto. */
    sources: 12,
    quote: 300,
} as const

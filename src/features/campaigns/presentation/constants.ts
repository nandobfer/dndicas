/** Apresentação da aventura (DND-171): o que o mestre publica para quem foi convidado e para o grupo. */
export const PRESENTATION_LIMITS = { synopsis: 1200, style: 80 } as const

/** Os dados do previsto que o mestre escolhe mostrar. */
export const PRESENTATION_FACTS = ["duration", "level", "players"] as const
export type PresentationFact = (typeof PRESENTATION_FACTS)[number]
export const PRESENTATION_FACT_LABELS: Record<PresentationFact, string> = { duration: "Duração", level: "Nível", players: "Número de jogadores" }

/** A confirmação só vale para os nomes que o mestre leu: o cabeçalho leva a marca que veio com a pergunta. */
export const CONFIRM_EXPOSURE_HEADER = "X-Confirm-Exposure"

export const PRESENTATION_FAILURES = {
    unavailable: "A sugestão por IA está desligada ou sem conexão. Escreva à mão ou peça a quem administra o Dndicas para ver Integrações › Agentes › Estruturador de campanhas.",
    provider: "O provedor de IA não respondeu. Tente mais tarde ou escreva à mão.",
    timeout: "A IA demorou demais para responder. Tente de novo ou escreva à mão.",
    answer: "A IA não devolveu um texto que dê para usar. Tente de novo ou escreva à mão.",
    interrupted: "A geração foi interrompida e pode ter sido cobrada. Peça de novo se quiser.",
    stopped: "A geração foi parada depois de enviada e pode ter sido cobrada.",
    access: "O acesso à campanha mudou durante a geração.",
    failed: "Não foi possível gerar a sugestão. Tente de novo ou escreva à mão.",
} as const
export type PresentationFailure = keyof typeof PRESENTATION_FAILURES

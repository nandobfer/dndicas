/** Duração real das execuções de uma aventura (DND-180). Premissas nossas, todas aqui: nenhuma é regra de D&D. */
export const TIMING = {
    /** Execuções comparáveis para sugerir uma duração (decisão D1). */
    sample: 2,
    /** Passo e mínimo da estimativa revisada, em minutos. */
    step: 5,
    /** A sugestão só aparece quando muda ao menos isto, em minutos e em parte da estimativa de agora. */
    change: { minutes: 5, ratio: 0.1 },
    /** Prolongada: passou do previsto nas duas medidas. */
    long: { minutes: 5, ratio: 0.25 },
    bottlenecks: 3,
    /** Cenas gravadas de uma vez. */
    scenes: 200,
    /** Execuções lidas ao mesmo tempo. */
    batch: 5,
} as const

/**
 * Como a cena terminou numa execução. `done`: concluída, ou jogada numa sessão que o mestre encerrou como terminada. `open`: jogada sem
 * dizer se acabou. `unmeasured`: aconteceu, ou pode ter acontecido, sem linha do tempo que diga quanto durou. `unplayed`: não foi alcançada.
 */
export const TIMING_STATES = ["done", "skipped", "postponed", "open", "unmeasured", "unplayed"] as const
export type TimingState = (typeof TIMING_STATES)[number]

/** A cena jogada perto da de agora. `mixed`: só uma parte dela foi jogada em outra versão. `resized`: um caminho de duração a condensou ou ampliou. Só as duas primeiras são comparáveis. */
export const TIMING_VERSIONS = ["same", "revised", "changed", "mixed", "resized"] as const
export type TimingVersion = (typeof TIMING_VERSIONS)[number]

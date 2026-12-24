/**
 * Encerramento da partida (DND-132): o que o mestre entrega à revisão, além do que foi gravado. Só ele lê. Módulo puro.
 */
export const PLAY_ORIGINS = ["shield", "manual", "import"] as const
export type PlayOrigin = (typeof PLAY_ORIGINS)[number]

/** Sessão reconstruída do histórico (DND-145): analisar todas de uma vez multiplicaria o custo, então cada uma espera o pedido do mestre. */
export const awaitsRequest = (play: { origin?: PlayOrigin; analysisId?: string; analyze?: string }) => play.origin === "import" && !play.analysisId && !play.analyze

export const CLOSING_LIMITS = { summary: 20_000, paragraph: 2000, notes: 200, shared: 50, title: 140 } as const

export interface PlayClosing {
    /** O que aconteceu, nas palavras do mestre. */
    summary: string
    /** Anotações do Escudo que a análise pode ler. Só dão contexto: nunca comprovam um fato. */
    notes: string[]
    /** Fatos do Escudo que o mestre deixou de fora; os demais entram sempre. */
    without: string[]
    /** Notas do diário, do mestre ou compartilhadas com ele, escolhidas uma a uma. */
    shared: string[]
    /** `false`: a sessão planejada continua em outra noite. `null`: o mestre ainda não disse. */
    finished: boolean | null
    revision: number
    updatedAt: number
}
export const emptyClosing = (): PlayClosing => ({ summary: "", notes: [], without: [], shared: [], finished: null, revision: 0, updatedAt: 0 })

/** Parágrafos do resumo, cada um citável sozinho. Os longos demais são divididos no fim de uma frase. */
export function paragraphsOf(summary: string): string[] {
    return summary.split(/\n\s*\n/).flatMap((block) => {
        const parts: string[] = []
        let rest = block.trim()
        while (rest.length > CLOSING_LIMITS.paragraph) {
            const head = rest.slice(0, CLOSING_LIMITS.paragraph)
            const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf("\n"))
            const at = stop > 0 ? stop + 1 : head.length
            parts.push(rest.slice(0, at).trim())
            rest = rest.slice(at).trim()
        }
        return rest ? [...parts, rest] : parts
    })
}

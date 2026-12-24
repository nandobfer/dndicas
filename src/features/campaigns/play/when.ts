/**
 * Quando a partida aconteceu (DND-145). As registradas na hora têm data e hora e não levam este campo; as reconstruídas de um histórico
 * têm só o dia, uma data aproximada ou nenhuma. `startedAt` continua preenchido para dar a ordem, mas nunca é mostrado como mais certo do que é.
 * Módulo puro: tela e servidor.
 */
export const PLAY_PRECISIONS = ["day", "approximate", "unknown"] as const
export type PlayPrecision = (typeof PLAY_PRECISIONS)[number]
export interface PlayWhen {
    /** `day`: o dia é certo, a hora não. */
    precision: PlayPrecision
    /** Como a fonte dizia ("verão de 2024"). Vazio: a fonte não dizia, ou quem lê é um jogador. */
    text: string
}
export const PLAY_WHEN_TEXT = 80

export const UNKNOWN_DATE = "data desconhecida"
const month = (at: number) => new Date(at).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })

/** O único jeito de mostrar a data de uma partida: `exact` só é usado quando a data é certa. */
export function playDate(at: number, when: PlayWhen | null | undefined, exact: (at: number) => string): string {
    if (!when) return exact(at)
    if (when.precision === "unknown") return UNKNOWN_DATE
    if (when.precision === "day") return new Date(at).toLocaleDateString("pt-BR")
    return `por volta de ${when.text || month(at)}`
}
/** "partida de 12/03/2024", "partida por volta de março de 2024", "partida de data desconhecida". */
export const playOf = (noun: string, at: number, when: PlayWhen | null | undefined, exact: (at: number) => string) => `${noun} ${when?.precision === "approximate" ? "" : "de "}${playDate(at, when, exact)}`

/** O texto da fonte é do mestre; o jogador só sabe que a data não é certa. */
export const publicWhen = (when: PlayWhen | null | undefined): PlayWhen | undefined => (when ? { precision: when.precision, text: "" } : undefined)

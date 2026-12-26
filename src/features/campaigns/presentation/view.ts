import { CAMPAIGN_FORMAT_LABELS } from "../format/constants"
import { playTimeText } from "../format/view"
import type { PresentationDraft } from "./schema"
import type { InviteCharacters, PresentationForecast, PublicPresentation } from "./types"

/** Regras e textos da apresentação (DND-171). A prévia do mestre e a publicação saem da mesma função. Módulo puro. */

type Facts = Pick<PublicPresentation, "sessions" | "minutes" | "level" | "players">
const factsOf = ({ sessions, minutes, level, players }: PresentationForecast, show: PresentationDraft["show"]): Facts => ({
    sessions: show.duration ? sessions : null,
    minutes: show.duration ? minutes : null,
    level: show.level ? level : null,
    players: show.players ? players : null,
})
export const presentationOf = ({ synopsis, style, show }: PresentationDraft, forecast: PresentationForecast): PublicPresentation => ({ synopsis: synopsis.trim(), style: style.trim(), format: forecast.format, ...factsOf(forecast, show) })

const FIELDS = ["synopsis", "style", "format", "sessions", "minutes", "level", "players"] as const satisfies readonly (keyof PublicPresentation)[]
export const samePresentation = (a: PublicPresentation, b: PublicPresentation) => FIELDS.every((key) => a[key] === b[key])
export const sameDraft = (a: PresentationDraft, b: PresentationDraft) => a.synopsis.trim() === b.synopsis.trim() && a.style.trim() === b.style.trim() && a.show.duration === b.show.duration && a.show.level === b.show.level && a.show.players === b.show.players

/** Os dados na ordem de leitura. O que o mestre não informou ou não quis mostrar não vira linha. */
export function presentationFacts({ format, style, level, players, ...time }: PublicPresentation): { label: string; value: string }[] {
    const duration = playTimeText(time)
    return [
        { label: "Formato", value: CAMPAIGN_FORMAT_LABELS[format] },
        ...(duration ? [{ label: "Duração", value: duration }] : []),
        ...(level !== null ? [{ label: "Nível", value: `Nível ${level}` }] : []),
        ...(players !== null ? [{ label: "Jogadores", value: players === 1 ? "1 jogador" : `${players} jogadores` }] : []),
        ...(style ? [{ label: "Estilo", value: style }] : []),
    ]
}

const joined = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} ou ${parts.at(-1)}` : (parts[0] ?? ""))
/** Como o convidado poderá ter um personagem. */
export function invitedCharactersText({ create, link, pregens }: InviteCharacters): string {
    const ways = [
        ...(pregens ? [pregens === 1 ? "escolher o personagem preparado que está livre" : `escolher um dos ${pregens} personagens preparados que estão livres`] : []),
        ...(create ? ["criar um personagem"] : []),
        ...(link ? ["usar uma ficha sua"] : []),
    ]
    if (ways.length) return `Depois de entrar, você poderá ${joined(ways)}.`
    return pregens === 0 ? "Todos os personagens preparados já foram escolhidos. Fale com o mestre para ter um personagem." : "O mestre vai cuidar do seu personagem. Fale com ele depois de entrar."
}

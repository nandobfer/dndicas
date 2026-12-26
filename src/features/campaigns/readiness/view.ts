import type { CharacterOptions } from "../character-options"
import type { ReadinessDto, ReadinessMember } from "./types"

/** Regras da prontidão (DND-171). Módulo puro. */

export interface StoredReadiness {
    /** As fichas que a pessoa tinha na mesa quando confirmou. */
    characterIds: string[]
    at: Date
}
/** Vale enquanto todas aquelas fichas seguem com ela na mesa e nenhuma partida terminou depois. */
export function readyWith(saved: StoredReadiness | null | undefined, active: readonly string[], lastPlayEnd: number | null): boolean {
    if (!saved?.characterIds?.length) return false
    return saved.characterIds.every((id) => active.includes(id)) && (lastPlayEnd === null || new Date(saved.at).getTime() > lastPlayEnd)
}

export type NextStep = { kind: "ready" | "confirm" } | { kind: "character"; pregens: boolean; create: boolean; link: boolean } | { kind: "blocked"; why: string }
/** O único próximo passo do jogador, só com o que o mestre liberou. */
export function nextStep(me: NonNullable<ReadinessDto["me"]>, { create, link }: CharacterOptions): NextStep {
    if (me.ready) return { kind: "ready" }
    if (me.characters.length) return { kind: "confirm" }
    if (me.pregens || create || link) return { kind: "character", pregens: !!me.pregens, create, link }
    return { kind: "blocked", why: me.pregens === 0 ? "Todos os personagens preparados já foram escolhidos. Fale com o mestre para ter um personagem." : "O mestre cuida dos personagens desta campanha. Fale com ele para receber o seu." }
}

export function readinessSummary(members: readonly Pick<ReadinessMember, "ready">[]): string {
    if (!members.length) return "Nenhum jogador entrou ainda"
    const ready = members.filter((member) => member.ready).length
    if (ready === members.length) return members.length === 1 ? "O jogador está pronto" : `Todos os ${members.length} jogadores estão prontos`
    return `${ready} de ${members.length} ${members.length === 1 ? "pronto" : "prontos"}`
}

type Me = NonNullable<ReadinessDto["me"]>
/** Por que a pessoa deixou de estar pronta com a tela aberta. Nulo: ela não estava, ou continua. */
export function lostReason(before: Me | null | undefined, after: Me | null | undefined): string | null {
    if (!before?.ready || !after || after.ready) return null
    if (!after.characters.length) return "Seu personagem saiu da campanha, e por isso você deixou de estar pronto."
    const kept = before.characters.every(({ id }) => after.characters.some((sheet) => sheet.id === id))
    return kept ? "A partida terminou. Avise quando estiver pronto para a próxima sessão." : "Seu personagem mudou. Avise de novo quando estiver pronto."
}

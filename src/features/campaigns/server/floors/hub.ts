import type { CheckChange } from "../checks"
import type { commitRoll } from "../dice-rolls"

/**
 * Rolagens e testes são da mesa inteira, mas cada andar tem a própria sala: a sala que gravou repassa o resultado às
 * demais da campanha, e cada uma escolhe quem pode ler com a mesma regra.
 */
export type TableNotice = { campaignId: string } & (
    | { kind: "roll"; saved: Awaited<ReturnType<typeof commitRoll>> }
    | { kind: "check"; change: CheckChange }
    /** A cena mudou fora da sala: ela relê paredes, tokens e luz e redistribui, sem derrubar ninguém (DND-159). */
    | { kind: "scene"; sceneId: string }
)
type Listener = (notice: TableNotice) => void
const hub = globalThis as typeof globalThis & { __tableListeners?: Set<Listener> }
type Departure = (campaignId: string, memberId: string, sceneId: string) => void
export const departures = ((globalThis as typeof globalThis & { __floorDepartures?: Set<Departure> }).__floorDepartures ??= new Set<Departure>())
/** Participante que passou a ver `sceneId`: as salas dos outros andares o desligam na hora, sem derrubar os demais. */
export function departMember(campaignId: string, memberId: string, sceneId: string) {
    for (const depart of departures) depart(campaignId, memberId, sceneId)
}
export const tableListeners = (hub.__tableListeners ??= new Set<Listener>())
/** Entrega às outras salas; quem grava já entregou à própria. */
export function shareTable(notice: TableNotice, own?: Listener) {
    for (const listen of tableListeners) if (listen !== own) listen(notice)
}

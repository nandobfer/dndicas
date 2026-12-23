import type { CheckChange } from "../checks"
import type { commitRoll } from "../dice-rolls"

/**
 * Rolagens e testes são da mesa inteira, mas cada andar tem a própria sala: a sala que gravou repassa o resultado às
 * demais da campanha, e cada uma escolhe quem pode ler com a mesma regra.
 */
export type TableNotice = { campaignId: string } & (
    | { kind: "roll"; saved: Awaited<ReturnType<typeof commitRoll>> }
    | { kind: "check"; change: CheckChange }
)
type Listener = (notice: TableNotice) => void
const hub = globalThis as typeof globalThis & { __tableListeners?: Set<Listener> }
export const tableListeners = (hub.__tableListeners ??= new Set<Listener>())
/** Entrega às outras salas; quem grava já entregou à própria. */
export function shareTable(notice: TableNotice, own: Listener) {
    for (const listen of tableListeners) if (listen !== own) listen(notice)
}

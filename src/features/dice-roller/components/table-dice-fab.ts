import { useSyncExternalStore } from "react"

export type TableDice = {
    /** Expande a barra a partir do botão clicado. */
    expand: (fab: HTMLElement) => void
    /** O botão acabou de aparecer no lugar da barra recolhida. */
    shown: (fab: HTMLElement) => void
}
let dice: TableDice | undefined
const listeners = new Set<() => void>()
const change = (next: typeof dice) => {
    dice = next
    listeners.forEach((notify) => notify())
}

/** A barra de dados da mesa, enquanto recolhida, assume o botão global de dados. Devolve quem desfaz o registro. */
export function registerTableDice(action: TableDice) {
    change(action)
    return () => {
        if (dice === action) change(undefined)
    }
}

/** Barra recolhida que o botão expande, ou `undefined` quando não há barra recolhida na tela. */
export const useTableDice = () =>
    useSyncExternalStore(
        (notify) => {
            listeners.add(notify)
            return () => listeners.delete(notify)
        },
        () => dice,
        () => undefined,
    )

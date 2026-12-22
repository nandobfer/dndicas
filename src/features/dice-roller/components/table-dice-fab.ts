import { useSyncExternalStore } from "react"

let expand: (() => void) | undefined
const listeners = new Set<() => void>()
const change = (next: typeof expand) => {
    expand = next
    listeners.forEach((notify) => notify())
}

/** A barra de dados da mesa, enquanto recolhida, assume o clique do botão global de dados. Devolve quem desfaz o registro. */
export function registerTableDice(action: () => void) {
    change(action)
    return () => {
        if (expand === action) change(undefined)
    }
}

/** Ação que expande a barra recolhida, ou `undefined` quando não há barra recolhida na tela. */
export const useTableDiceExpand = () =>
    useSyncExternalStore(
        (notify) => {
            listeners.add(notify)
            return () => listeners.delete(notify)
        },
        () => expand,
        () => undefined,
    )

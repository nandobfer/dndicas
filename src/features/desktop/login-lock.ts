import { useSyncExternalStore } from "react"

/** Método de login em andamento. Os dois gravam o mesmo cookie, então só um roda por vez, mesmo que a tela remonte. */
export type LoginMethod = "password" | "google"

let active: LoginMethod | null = null
const listeners = new Set<() => void>()

function publish(next: LoginMethod | null) {
    active = next
    for (const listener of listeners) listener()
}

/** Devolve `false` quando já existe um login em andamento. */
export function claimLogin(method: LoginMethod): boolean {
    if (active) return false
    publish(method)
    return true
}

/** Só depois que nenhuma requisição do método pode mais gravar a sessão. */
export const releaseLogin = () => publish(null)

function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

export const useLoginMethod = () => useSyncExternalStore(subscribe, () => active, () => null)

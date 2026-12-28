import { useEffect, useSyncExternalStore } from "react"

/** O que está acontecendo atrás do cabeçalho recolhido. `live` é a gravação em curso: vem antes de tudo. */
export type HeaderAlert = { id: string; text: string; live: boolean }

const none: HeaderAlert[] = []
let alerts = none
const listeners = new Set<() => void>()
const change = (next: HeaderAlert[]) => {
    alerts = next
    listeners.forEach((notify) => notify())
}
const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}
export const useHeaderAlerts = () => useSyncExternalStore(subscribe, () => alerts, () => none)

/** Mostra um aviso no ícone do cabeçalho da mesa enquanto houver texto. */
export function useHeaderAlert(id: string, text: string | false | null | undefined, live = false) {
    useEffect(() => {
        if (!text) return
        const alert = { id, text, live }
        change([...alerts, alert].sort((a, b) => Number(b.live) - Number(a.live)))
        return () => change(alerts.filter((other) => other !== alert))
    }, [id, text, live])
}

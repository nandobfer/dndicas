import { useSyncExternalStore } from "react"
import { capabilities, preferences, type Capability, type Preference } from "./contracts"

export type Preferences = Readonly<Record<Capability, Preference>>
const KEY = "dndicas:vtt-engine"
const initial: Preferences = { grid: "auto", measurement: "auto", collision: "auto", map: "auto", movement: "auto", light: "auto", sight: "auto", fog: "auto", compose: "auto" }
const listeners = new Set<() => void>()
let chosen: Preferences | undefined

function read(): Preferences {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown> | null
        return Object.fromEntries(capabilities.map((c) => [c, preferences.find((p) => p === saved?.[c]) ?? "auto"])) as Preferences
    } catch {
        return initial
    }
}
/**
 * Motor escolhido para cada recurso, nesta janela. Lido do aparelho uma vez: outra mesa aberta no mesmo navegador pode ser o outro lado de uma
 * comparação, e a escolha dela só vale aqui na próxima abertura da página.
 */
export const enginePreferences = () => (chosen ??= read())
export function setEnginePreference(capability: Capability, preference: Preference) {
    chosen = { ...enginePreferences(), [capability]: preference }
    try {
        // Grava só o que mudou: o resto guardado pode ser de outra janela.
        localStorage.setItem(KEY, JSON.stringify({ ...read(), [capability]: preference }))
    } catch {
        // Sem armazenamento, a escolha vale até fechar a página.
    }
    listeners.forEach((notify) => notify())
}
export function watchEnginePreferences(notify: () => void) {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}
export const useEnginePreferences = () => useSyncExternalStore(watchEnginePreferences, enginePreferences, () => initial)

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
/** Motor escolhido para cada recurso, só neste aparelho. */
export const enginePreferences = () => (chosen ??= read())
export function setEnginePreference(capability: Capability, preference: Preference) {
    chosen = { ...enginePreferences(), [capability]: preference }
    try {
        localStorage.setItem(KEY, JSON.stringify(chosen))
    } catch {
        // Sem armazenamento, a escolha vale até fechar a página.
    }
    listeners.forEach((notify) => notify())
}
export function watchEnginePreferences(notify: () => void) {
    const other = (e: StorageEvent) => {
        if (e.key !== KEY && e.key !== null) return
        chosen = undefined
        notify()
    }
    listeners.add(notify)
    window.addEventListener("storage", other)
    return () => {
        listeners.delete(notify)
        window.removeEventListener("storage", other)
    }
}
export const useEnginePreferences = () => useSyncExternalStore(watchEnginePreferences, enginePreferences, () => initial)

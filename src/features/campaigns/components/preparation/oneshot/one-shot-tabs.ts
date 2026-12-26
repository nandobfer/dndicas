import { ClipboardCheck, ClipboardList, Compass, LayoutGrid, MapPinned, Swords, Users, VenetianMask, type LucideIcon } from "lucide-react"
import type { PreparationLocation } from "../../../world/links"

/** A central da one-shot (DND-174): só o que leva à mesa fica em destaque. O resto mora em "Mais recursos". */
export const ONE_SHOT_TABS = [
    { id: "overview", label: "Visão geral", icon: Compass },
    { id: "script", label: "Roteiro", icon: ClipboardList },
    { id: "characters", label: "Personagens", icon: Users },
    { id: "cast", label: "Elenco", icon: VenetianMask },
    { id: "places", label: "Lugares", icon: MapPinned },
    { id: "encounters", label: "Encontros", icon: Swords },
    { id: "check", label: "Conferência", icon: ClipboardCheck },
    { id: "more", label: "Mais recursos", icon: LayoutGrid },
] as const satisfies readonly { id: string; label: string; icon: LucideIcon }[]
export type OneShotTab = (typeof ONE_SHOT_TABS)[number]["id"]

/** O roteiro, o elenco, os lugares, os encontros e a conferência são partes da mesma sessão. */
export const isSessionTab = (tab: OneShotTab) => tab !== "overview" && tab !== "characters" && tab !== "more"

export function oneShotTab(location: PreparationLocation): OneShotTab {
    switch (location.area) {
        case "visao-geral":
            return "overview"
        case "personagens":
            return "characters"
        case "sessoes":
            if (location.encounter || (location.part === "encontros" && !location.cast)) return "encounters"
            if (location.cast) return "cast"
            if (location.part) return "places"
            return location.ready ? "check" : "script"
        default:
            return "more"
    }
}

const SESSION = { area: "sessoes", cast: false, castScenes: false, ready: false, part: null, routes: null, encounter: null } as const
/** Trocar de aba mantém a sessão escolhida. */
export const ONE_SHOT_PLACES: Record<OneShotTab, Partial<PreparationLocation>> = {
    overview: { area: "visao-geral" },
    script: SESSION,
    characters: { area: "personagens" },
    cast: { ...SESSION, cast: true },
    places: { ...SESSION, part: "lugares" },
    encounters: { ...SESSION, part: "encontros" },
    check: { ...SESSION, ready: true },
    more: { area: "mais-recursos" },
}

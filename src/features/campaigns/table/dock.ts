import { useSyncExternalStore } from "react"

/** Painéis da mesa em tela pequena. Um por vez; `sheets` e `fight` são janelas, os demais abrem acima do dock. */
export type DockPanel = "tools" | "options" | "sheets" | "fight" | "dice" | "call" | "more" | "people"
export type Offer = "tools" | "dice" | "sheets" | "fight"
type State = {
    panel?: DockPanel
    /** A mesa está na tela. As mesmas janelas também abrem no lobby, onde não há dock. */
    table: boolean
    offers: Partial<Record<Offer, string>>
}

const empty: State = { table: false, offers: {} }
let state = empty
const listeners = new Set<() => void>()
function change(patch: Partial<State>) {
    state = { ...state, ...patch }
    listeners.forEach((notify) => notify())
}
const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}

export const isWindow = (panel?: string): panel is "sheets" | "fight" => panel === "sheets" || panel === "fight"

/** Abre um painel no lugar do que estiver aberto; sem argumento, fecha. */
export function showDock(panel?: DockPanel) {
    if (state.panel !== panel) change({ panel })
}
/** Fecha só se algum destes for o painel aberto. */
export function closeDock(...panels: DockPanel[]) {
    if (state.panel && panels.includes(state.panel)) change({ panel: undefined })
}
export const toggleDock = (panel: DockPanel) => showDock(state.panel === panel ? undefined : panel)

export const markTable = (table: boolean) => change({ table })

/** Anuncia que um painel existe nesta mesa, com o complemento do rótulo. Devolve quem desfaz o anúncio. */
export function offerDock(name: Offer, detail = "") {
    change({ offers: { ...state.offers, [name]: detail } })
    return () => {
        const offers = { ...state.offers }
        delete offers[name]
        change({ offers })
    }
}
export const useDock = () => useSyncExternalStore(subscribe, () => state, () => empty)

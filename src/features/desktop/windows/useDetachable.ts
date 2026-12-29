"use client"

import { createContext, useContext, useEffect, useInsertionEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import type { DesktopWindowKind } from "../contracts"
import { dismissPending, emptyWindows, forget, mountSlot, onWindows, reveal, updateSlot, windowsState, type Slot, type WindowTarget } from "./coordinator"

/** Mesa em que as janelas podem ser destacadas. Sem valor, na web ou fora dela, nada muda. */
export const DesktopWindowsContext = createContext<string | null>(null)
export const useDesktopWindows = () => useSyncExternalStore(onWindows, windowsState, emptyWindows)

type Options = {
    title: string
    hidden?: boolean
    close: () => void
    onZoom?: (zoom: number) => void
    /** Recolhida com as outras em "Ver como jogador". */
    onCollapse?: () => void
    /** Onde o conteúdo fica na página principal. Lido a cada volta. */
    home?: () => Element
    /** Elemento à parte para menus e diálogos, quando o conteúdo não fica direto no `body`. */
    overlay?: boolean
}
export type Detachable = { slot: Slot; host: HTMLElement; overlay: HTMLElement; detached: boolean; busy: boolean; forget: () => void; /** Mostra de novo o que foi recolhido. */ reveal: () => void }

const body = () => document.body

function createSlot(target: WindowTarget, context: string, { title, hidden = false, close, onZoom, onCollapse, home = body, overlay }: Options) {
    const element = () => {
        const host = document.createElement("div")
        // Sem caixa própria: o conteúdo se posiciona como se estivesse direto no `body`.
        host.className = "contents"
        return host
    }
    const host = element(),
        over = overlay ? element() : host
    // Um diálogo modal esconde dos leitores de tela o que está fora dele, menos regiões `aria-live`.
    if (overlay) over.setAttribute("aria-live", "off")
    const homes = new Map<HTMLElement, () => Element>([[host, home]])
    if (overlay) homes.set(over, body)
    const slot: Slot = { ...target, context, title, hidden, homes, phase: "docked", turn: 0, zoom: null, close, onZoom, onCollapse }
    return { slot, host, overlay: over }
}

/** `null` quando a janela não pode ser destacada: quem usa segue como na web. Decidido uma vez, na abertura. */
export function useDetachable(target: WindowTarget | undefined, options: Options): Detachable | null {
    const inside = useContext(DesktopWindowsContext)
    const [created] = useState(() => {
        const context = inside ?? windowsState().context
        return context && target ? createSlot(target, context, options) : null
    })
    // Antes dos efeitos do conteúdo, que já medem a tela.
    useInsertionEffect(() => {
        if (!created) return
        for (const [element, home] of created.slot.homes) home().append(element)
        return () => created.slot.homes.forEach((_, element) => element.remove())
    }, [created])
    useLayoutEffect(() => (created ? mountSlot(created.slot) : undefined), [created])
    const { title, hidden = false, close, onZoom, onCollapse } = options
    useLayoutEffect(() => {
        if (created) updateSlot(created.slot, { title, hidden, close, onZoom, onCollapse })
    })
    const phase = useSyncExternalStore(
        onWindows,
        () => created?.slot.phase ?? "docked",
        () => "docked",
    )
    const { collapsed } = useDesktopWindows()
    if (!created) return null
    return { ...created, detached: phase === "detached", busy: phase === "opening" || collapsed, forget: () => forget(created.slot), reveal: () => reveal(created.slot) }
}

/** Reabre o que estava destacado, quando o módulo já sabe o que a pessoa pode ver. `false` em `open`: não existe mais. */
export function useRestoredWindows(kind: DesktopWindowKind, ready: boolean, open: (key: string) => boolean) {
    const { pending } = useDesktopWindows()
    const opener = useRef(open)
    useLayoutEffect(() => {
        opener.current = open
    })
    useEffect(() => {
        if (!ready) return
        for (const target of pending) if (target.kind === kind && !opener.current(target.key)) dismissPending(target.key)
    }, [pending, ready, kind])
}

import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { closeDock, showDock, useDock } from "../table/dock"

/** Tempo para o ponteiro atravessar uma folga ou voltar antes de recolher. */
export const HEADER_CLOSE_MS = 250
const MENU = '[aria-haspopup="menu"]'
/** Menus saem em portal: tocar neles não é tocar fora. */
const FLOATING = "[role=menu], [data-radix-popper-content-wrapper]"

/**
 * Abre e recolhe o cabeçalho da mesa. Em tela pequena as ações são o painel `more` do dock, um por vez com os demais.
 * Os eventos são nativos do DOM: os do React atravessam portais, e mexer numa janela aberta pelo cabeçalho o abriria.
 */
export function useTableHeader(root: RefObject<HTMLElement | null>, compact: boolean) {
    const [expanded, expand] = useState(false),
        { panel } = useDock()
    const open = compact ? panel === "more" : expanded
    const latest = useRef({ open, panel })
    useEffect(() => {
        latest.current = { open, panel }
    })
    const change = useCallback(
        (next: boolean) => {
            if (!compact) expand(next)
            else if (next) showDock("more")
            else closeDock("more")
        },
        [compact],
    )
    useEffect(() => {
        const header = root.current!
        const abort = new AbortController(),
            { signal } = abort
        let hovered = false,
            focused = false,
            /** Aberto por toque: sem ponteiro parado nem foco, só um toque fora ou no ícone, Esc ou uma escolha no painel o recolhe. */
            tapped = false,
            /** Recolhido com Esc: o ponteiro parado sobre a faixa não a reabre. */
            dismissed = false,
            pointer = "",
            timer: ReturnType<typeof setTimeout> | undefined
        const inside = (target: EventTarget | null) => target instanceof Node && header.contains(target)
        const actions = (target: EventTarget | null) => target instanceof Element && !!target.closest("[data-table-actions]")
        const held = () => hovered || focused || tapped || !!header.querySelector(`${MENU}[aria-expanded="true"]`)
        const settle = () => {
            clearTimeout(timer)
            timer = setTimeout(() => {
                if (!held()) change(false)
            }, HEADER_CLOSE_MS)
        }
        const show = (touch = false) => {
            clearTimeout(timer)
            tapped = touch || (tapped && latest.current.open)
            dismissed = false
            change(true)
        }
        const hide = () => {
            clearTimeout(timer)
            tapped = false
            change(false)
        }
        const hover = (e: PointerEvent) => {
            // Com botão pressionado é um arraste que passou por cima, como o de um token.
            if (e.pointerType === "touch" || e.buttons) return
            hovered = true
            clearTimeout(timer)
            // Outro painel do dock aberto continua: só um clique o troca.
            if (!dismissed && !latest.current.open && !(compact && latest.current.panel)) show()
        }
        header.addEventListener("pointerover", hover, { signal })
        header.addEventListener("pointermove", hover, { signal })
        header.addEventListener(
            "pointerout",
            (e) => {
                if (inside(e.relatedTarget)) return
                hovered = false
                dismissed = false
                settle()
            },
            { signal },
        )
        header.addEventListener(
            "focusin",
            ({ target }) => {
                // Só foco de teclado: clicar num botão não prende o cabeçalho aberto.
                if (!(target instanceof Element) || !target.matches(":focus-visible")) return
                focused = true
                if (!compact && (!dismissed || actions(target))) show()
            },
            { signal },
        )
        header.addEventListener(
            "focusout",
            (e) => {
                if (inside(e.relatedTarget)) return
                focused = false
                settle()
            },
            { signal },
        )
        header.addEventListener(
            "click",
            (e) => {
                const target = e.target as Element
                const toggle = target.closest("[data-table-header-toggle]")
                if (actions(target) || (!toggle && target.closest("a, button"))) return
                // Com o mouse a faixa já abriu ao passar por ela: o clique não a recolhe. `detail` 0 é o teclado.
                if ((pointer === "touch" || !e.detail) && latest.current.open) hide()
                else show(pointer === "touch")
            },
            { signal },
        )
        document.addEventListener(
            "pointerdown",
            (e) => {
                pointer = e.pointerType
                if (inside(e.target) || (e.target instanceof Element && e.target.closest(FLOATING))) return
                hovered = focused = false
                if (latest.current.open) hide()
            },
            { signal, capture: true },
        )
        document.addEventListener(
            "keydown",
            (e) => {
                if (e.key !== "Escape" || e.defaultPrevented || !latest.current.open) return
                dismissed = true
                // O foco não pode ficar num botão que acabou de sumir.
                if (actions(document.activeElement)) header.querySelector<HTMLElement>("[data-table-header-toggle]")?.focus({ preventScroll: true })
                hide()
            },
            { signal },
        )
        // Fechar o menu com o ponteiro longe da faixa não gera nenhum outro evento nela.
        const menus = new MutationObserver((changes) => {
            // O próprio ícone também muda de `aria-expanded` quando a faixa abre.
            if (changes.some(({ target }) => target instanceof Element && target.matches(MENU))) settle()
        })
        menus.observe(header, { subtree: true, attributes: true, attributeFilter: ["aria-expanded"] })
        return () => {
            clearTimeout(timer)
            menus.disconnect()
            abort.abort()
        }
    }, [root, compact, change])
    return open
}

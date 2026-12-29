import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { usePortalHost } from "@/components/ui/portal-host"
import { useIsPresent } from "framer-motion"
import { GlassWindow } from "@/components/ui/glass-window"
import { WINDOW_OPEN_TOP } from "@/components/ui/glass-window-bounds"
import { useMinimizedWindow } from "@/core/context/minimized-windows"
import { useCompactWindows } from "../../hooks/useTableShell"
import { CoveredWindows } from "../table/CoveredWindows"
import { reveal, showWindow, useCoverable, useWindowLayer } from "../table/window-layer"

/** Quem fecha a janela de dentro dela volta ao controle que a abriu, em vez de perder o foco para a página. */
export function useOpenerFocus(root: RefObject<HTMLElement | null>, leaving: boolean) {
    const opener = useRef<Element | null>(null)
    useEffect(() => {
        opener.current ??= document.activeElement
        if (leaving && root.current?.contains(document.activeElement) && opener.current instanceof HTMLElement)
            opener.current.focus({ preventScroll: true })
    }, [root, leaving])
}

const positions = { side: { x: 28, y: WINDOW_OPEN_TOP }, front: { x: 72, y: WINDOW_OPEN_TOP } }
const sizes = {
    call: { width: "min(440px,92vw)", height: "min(640px,80dvh)" },
    screen: { width: "min(960px,92vw)", height: "min(620px,82dvh)" },
    recording: { width: "min(420px,92vw)", height: "min(360px,82dvh)" },
    sessions: { width: "min(480px,92vw)", height: "min(560px,82dvh)" },
    diagnostics: { width: "min(460px,92vw)", height: "min(620px,82dvh)" },
    confirm: { width: "min(420px,92vw)", height: "min(280px,82dvh)" },
}

/**
 * Janela pequena da mesa, na pilha da Preparação; com `front`, fica acima da pilha. Esc fecha só a que está com o foco. Dentro de
 * `AnimatePresence` ela sai com transição; sem ele, ou quando quem a contém some, sai na hora.
 */
export function TableWindow({
    title,
    close,
    size,
    front,
    attention = 0,
    children,
}: {
    title: string
    close: () => void
    size: keyof typeof sizes
    /** Confirmação ou lista aberta de dentro de outra janela: fica por cima, recebe o foco e não minimiza. */
    front?: boolean
    /** Muda quando alguém pede a janela de novo: minimizada, ela volta como estava. */
    attention?: number
    children: ReactNode
}) {
    const docked = useCompactWindows(),
        leaving = !useIsPresent()
    const host = usePortalHost()
    const root = useRef<HTMLDivElement>(null),
        body = useRef<HTMLDivElement>(null)
    const [mini, minimize] = useState(false),
        [called, answer] = useState(attention)
    if (called !== attention) {
        answer(attention)
        minimize(false)
    }
    const id = useId(),
        { layer } = useWindowLayer("preparation", id),
        visible = !front && !mini && !leaving
    const answered = useRef(attention),
        restored = useRef(false)
    useEffect(() => {
        if (!visible) return
        const again = answered.current !== attention || restored.current
        restored.current = false
        answered.current = attention
        return showWindow("preparation", again ? id : null)
    }, [visible, attention, id])
    useCoverable(root, id, title, visible)
    useMinimizedWindow({
        id,
        title,
        minimized: mini && !leaving,
        restore: () => {
            restored.current = true
            reveal(root.current, () => minimize(false))
        },
        close,
    })
    useOpenerFocus(root, leaving)
    useEffect(() => {
        if (front) body.current?.focus({ preventScroll: true })
    }, [front])
    return createPortal(
        <div
            ref={root}
            inert={leaving}
            hidden={mini}
            data-window-group={front ? undefined : "preparation"}
            data-window-id={id}
            data-touch-targets
            className={`pointer-events-none fixed inset-0 ${front ? "z-[52]" : layer} ${docked ? "safe-window-layer" : ""}`}
            onKeyDown={(e) => {
                // Um seletor ou menu aberto dentro da janela já tratou este Esc.
                if (e.key !== "Escape") return
                e.stopPropagation()
                if (!e.defaultPrevented) close()
            }}
        >
            <GlassWindow
                docked={docked}
                id={`table-${title}`}
                title={title}
                actions={!front && <CoveredWindows id={id} />}
                onClose={close}
                onMinimize={front ? undefined : () => minimize(true)}
                onFocus={() => {}}
                zIndex={1}
                initialPosition={front ? positions.front : positions.side}
                initialSize={sizes[size]}
                minSize={{ width: 300, height: 200 }}
            >
                <div
                    ref={body}
                    role="dialog"
                    aria-label={title}
                    tabIndex={-1}
                    className="@container flex min-h-full flex-col gap-3 text-sm outline-none"
                >
                    {children}
                </div>
            </GlassWindow>
        </div>,
        host ?? document.body,
    )
}

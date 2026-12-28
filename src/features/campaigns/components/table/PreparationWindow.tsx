import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { useIsPresent } from "framer-motion"
import { GlassWindow } from "@/components/ui/glass-window"
import { WINDOW_OPEN_TOP, type WindowLayout } from "@/components/ui/glass-window-bounds"
import { Button } from "@/components/ui/opex/button"
import { useMinimizedWindow } from "@/core/context/minimized-windows"
import { useCompactWindows } from "../../hooks/useTableShell"
import { useOpenerFocus } from "../window/TableWindow"
import { CoveredWindows } from "./CoveredWindows"
import { bringForward, reveal, showWindow, useCoverable, useCovered, useWindowLayer, type WindowGroup } from "./window-layer"

const positions = { editor: { x: 72, y: WINDOW_OPEN_TOP }, preparation: { x: 8, y: WINDOW_OPEN_TOP }, shield: { x: 24, y: WINDOW_OPEN_TOP } }
const sizes = {
    wide: { width: "min(1440px,94vw)", min: 360 },
    editor: { width: "min(820px,88vw)", min: 360 },
    preparation: { width: "min(720px,90vw)", min: 360 },
    /** Ficha de personagem: o desenho desktop em escala. */
    sheet: { width: "min(1200px,90vw)", min: 360 },
    /** Janelas de comando da mesa: estreitas, para o centro do mapa ficar livre. */
    panel: { width: "min(440px,92vw)", min: 320 },
    library: { width: "min(640px,92vw)", min: 320 },
    sound: { width: "min(460px,92vw)", min: 320 },
    shield: { width: "min(480px,92vw)", min: 320 },
}
type CloseGuard = (close: () => void) => void
export const PreparationCloseGuard = createContext<RefObject<CloseGuard | null> | null>(null)
export const PreparationVisible = createContext(true)

export function PreparationWindow({
    title,
    children,
    close,
    editor = false,
    wide = false,
    compact = false,
    size = wide ? "wide" : compact ? "sound" : editor ? "editor" : "preparation",
    hidden = false,
    attention = 0,
    layout,
    onLayoutChange,
    actions,
}: {
    title: string
    children: ReactNode
    close: () => void
    editor?: boolean
    wide?: boolean
    /** Janela auxiliar estreita, no canto, para deixar o centro do mapa livre. */
    compact?: boolean
    size?: keyof typeof sizes
    hidden?: boolean
    /** Muda quando alguém pede a janela de novo: ela volta à frente de todas e, minimizada, sai da barra com tudo o que estava aberto. */
    attention?: number
    /** Onde a janela estava da última vez, lido só ao abrir. */
    layout?: WindowLayout
    onLayoutChange?: (layout: WindowLayout) => void
    /** Controles próprios no cabeçalho da janela. */
    actions?: ReactNode
}) {
    const group: WindowGroup = compact ? "sound" : size === "shield" ? "shield" : "preparation"
    const [mini, minimize] = useState(false)
    const [called, answer] = useState(attention)
    if (called !== attention) {
        answer(attention)
        minimize(false)
    }
    // Dentro de `AnimatePresence`, a janela ainda está na tela enquanto sai: já não recebe foco nem ponteiro e libera a camada.
    const leaving = !useIsPresent()
    const present = useContext(PreparationVisible) && !hidden && !leaving,
        visible = present && !mini
    const guard = useRef<CloseGuard | null>(null)
    const root = useRef<HTMLDivElement>(null)
    const id = useId()
    const { layer } = useWindowLayer(group, id)
    const { preparation: covered } = useCovered(id),
        docked = useCompactWindows()
    const answered = useRef(attention),
        restored = useRef(false)
    useEffect(() => {
        if (!visible) return
        // Voltar da barra também é pedir a janela pelo nome: ela não pode reaparecer atrás de outra do grupo.
        const again = answered.current !== attention || restored.current
        restored.current = false
        answered.current = attention
        return showWindow(group, again ? id : null)
    }, [visible, group, attention, id])
    useOpenerFocus(root, leaving)
    useCoverable(root, id, title, visible, group)
    const leave = () => (guard.current ? guard.current(close) : close())
    const restore = () => {
        restored.current = true
        reveal(root.current, () => minimize(false))
    }
    useMinimizedWindow({
        id,
        title,
        minimized: mini && !leaving,
        hidden,
        restore,
        // Com algo por salvar, a janela volta antes: é nela que a confirmação aparece.
        close: () => {
            if (guard.current) restore()
            leave()
        },
    })
    return createPortal(
        <div ref={root} inert={leaving} data-window-group={group} data-window-id={id} data-touch-targets hidden={hidden || mini} className={`safe-window-layer pointer-events-none fixed inset-0 ${layer}`}>
            <GlassWindow
                docked={docked}
                id={wide ? "battlemap-editor" : editor ? "scene-editor" : group}
                layout={layout}
                onLayoutChange={onLayoutChange}
                actions={
                    <>
                        {actions}
                        <CoveredWindows id={id} group={group} />
                    </>
                }
                title={title}
                onClose={leave}
                onMinimize={() => minimize(true)}
                onFocus={() => {}}
                zIndex={1}
                initialPosition={editor ? positions.editor : group === "shield" ? positions.shield : positions.preparation}
                initialSize={{ width: sizes[size].width, height: wide ? "90dvh" : "min(780px, calc(100dvh - 6rem))" }}
                minSize={{ width: sizes[size].min, height: 300 }}
            >
                <PreparationVisible.Provider value={visible}>
                    <PreparationCloseGuard.Provider value={guard}>
                        {compact ? (
                            <div>
                                {children}
                                {/* Em tela estreita o som encobre a outra janela e o botão dela no cabeçalho. */}
                                {covered && (
                                    <div className="sticky -bottom-4 z-10 bg-background px-3 py-2">
                                        <Button variant="outline" className="w-full" onClick={() => bringForward(covered)}>
                                            <span className="truncate">Mostrar · {covered.title}</span>
                                        </Button>
                                    </div>
                                )}
                            </div>
                        ) : (
                            children
                        )}
                    </PreparationCloseGuard.Provider>
                </PreparationVisible.Provider>
            </GlassWindow>
        </div>,
        document.body,
    )
}

import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { useIsPresent } from "framer-motion"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import { useCompactWindows } from "../../hooks/useTableShell"
import { reveal, soundFront, useCoverable, useCovered, useWindowLayer } from "./window-layer"

// Constantes de módulo: o `GlassWindow` reposiciona a janela quando a referência da posição muda.
const positions = { editor: { x: 72, y: 0 }, preparation: { x: 8, y: 0 } }
const sizes = {
    wide: { width: "min(1440px,94vw)", min: 360 },
    editor: { width: "min(820px,88vw)", min: 360 },
    preparation: { width: "min(720px,90vw)", min: 360 },
    /** Janelas de comando da mesa: estreitas, para o centro do mapa ficar livre. */
    panel: { width: "min(440px,92vw)", min: 320 },
    library: { width: "min(640px,92vw)", min: 320 },
    sound: { width: "min(460px,92vw)", min: 320 },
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
    /** Muda quando alguém pede a janela de novo: ela volta à frente e, minimizada, reabre com tudo o que estava aberto. */
    attention?: number
}) {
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
    const { behind, layer } = useWindowLayer(compact)
    const covered = useCovered(),
        docked = useCompactWindows()
    useEffect(() => {
        if (!visible) return
        if (!compact) return soundFront.cover()
        soundFront.set(true)
        // Clicar numa janela encoberta também a traz de volta.
        const pick = ({ target }: PointerEvent) => {
            const picked = target instanceof Element && target.closest("[data-glass-window]")
            if (picked) soundFront.set(!!root.current?.contains(picked))
        }
        document.addEventListener("pointerdown", pick, true)
        return () => {
            document.removeEventListener("pointerdown", pick, true)
            soundFront.set(false)
        }
    }, [visible, compact, attention])
    // Quem fecha a janela de dentro dela volta ao controle que a abriu, em vez de perder o foco para a página.
    const opener = useRef<Element | null>(null)
    useEffect(() => {
        opener.current ??= document.activeElement
        const el = root.current
        if (leaving && el?.contains(document.activeElement) && opener.current instanceof HTMLElement)
            opener.current.focus({ preventScroll: true })
    }, [leaving])
    useCoverable(root, title, present && !compact, mini, () => minimize(false))
    return createPortal(
        <>
            <div ref={root} inert={leaving} data-touch-targets hidden={hidden || mini} className={`safe-window-layer pointer-events-none fixed inset-0 ${layer}`}>
                <GlassWindow
                    docked={docked}
                    id={wide ? "battlemap-editor" : compact ? "sound" : editor ? "scene-editor" : "preparation"}
                    title={title}
                    onClose={() => (guard.current ? guard.current(close) : close())}
                    onMinimize={() => minimize(true)}
                    onFocus={() => {}}
                    zIndex={1}
                    initialPosition={editor ? positions.editor : positions.preparation}
                    initialSize={{ width: sizes[size].width, height: wide ? "90dvh" : "min(780px, calc(100dvh - 6rem))" }}
                    minSize={{ width: sizes[size].min, height: 300 }}
                >
                    <PreparationVisible.Provider value={visible}>
                        <PreparationCloseGuard.Provider value={guard}>
                            {compact ? (
                                <div>
                                    {children}
                                    {/* Em tela estreita o som encobre a outra janela e o botão dela no cabeçalho. */}
                                    {covered && !behind && (
                                        <div className="sticky -bottom-4 z-10 bg-background px-3 py-2">
                                            <Button variant="outline" className="w-full" onClick={covered.show}>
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
            </div>
            {/* A preparação pode encobrir até o botão do cabeçalho: o do som fica sempre por cima. */}
            {!leaving && (mini || (compact && behind)) && (
                <div hidden={hidden} className={`safe-window-layer pointer-events-none fixed inset-0 ${compact ? "z-[49]" : "z-[48]"}`}>
                    <Button
                        className={`pointer-events-auto absolute left-3 max-w-[85vw] truncate ${compact ? "bottom-28" : editor ? "bottom-16" : "bottom-4"}`}
                        onClick={() => reveal(root.current, () => (mini ? minimize(false) : soundFront.set(true)))}
                    >
                        {mini ? "Restaurar" : "Mostrar"} · {title}
                    </Button>
                </div>
            )}
        </>,
        document.body,
    )
}

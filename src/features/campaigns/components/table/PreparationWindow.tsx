import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import { soundFront, useCovered, useWindowLayer } from "./window-layer"

const positions = { editor: { x: 72, y: 0 }, preparation: { x: 8, y: 0 } }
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
    const present = useContext(PreparationVisible) && !hidden,
        visible = present && !mini
    const guard = useRef<CloseGuard | null>(null)
    const root = useRef<HTMLDivElement>(null)
    const { behind, layer } = useWindowLayer(compact)
    const covered = useCovered()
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
    useEffect(() => {
        if (compact || !present) return
        return soundFront.offer({
            title,
            visible: !mini,
            show() {
                minimize(false)
                soundFront.set(false)
            },
        })
    }, [compact, present, mini, title])
    return createPortal(
        <>
            <div ref={root} hidden={hidden || mini} className={`safe-window-layer pointer-events-none fixed inset-0 ${layer}`}>
                <GlassWindow
                    id={wide ? "battlemap-editor" : compact ? "sound" : editor ? "scene-editor" : "preparation"}
                    title={title}
                    onClose={() => (guard.current ? guard.current(close) : close())}
                    onMinimize={() => minimize(true)}
                    onFocus={() => {}}
                    zIndex={1}
                    initialPosition={editor ? positions.editor : positions.preparation}
                    initialSize={{
                        width: wide ? "min(1440px,94vw)" : compact ? "min(460px,92vw)" : editor ? "min(820px,88vw)" : "min(720px,90vw)",
                        height: wide ? "90dvh" : "min(780px, calc(100dvh - 6rem))",
                    }}
                    minSize={{ width: compact ? 320 : 360, height: 300 }}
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
            {(mini || (compact && behind)) && (
                <div hidden={hidden} className={`safe-window-layer pointer-events-none fixed inset-0 ${compact ? "z-[49]" : "z-[48]"}`}>
                    <Button
                        className={`pointer-events-auto absolute left-3 max-w-[85vw] truncate ${compact ? "bottom-28" : editor ? "bottom-16" : "bottom-4"}`}
                        onClick={() => (mini ? minimize(false) : soundFront.set(true))}
                    >
                        {mini ? "Restaurar" : "Mostrar"} · {title}
                    </Button>
                </div>
            )}
        </>,
        document.body,
    )
}

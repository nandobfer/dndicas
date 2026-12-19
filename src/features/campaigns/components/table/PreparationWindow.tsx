import { useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"

export function PreparationWindow({
    title,
    children,
    close,
    editor = false,
    hidden = false,
}: {
    title: string
    children: ReactNode
    close: () => void
    editor?: boolean
    hidden?: boolean
}) {
    const [mini, minimize] = useState(false)
    return createPortal(
        <div hidden={hidden} className="pointer-events-none fixed inset-0 z-[48]">
            <div hidden={mini}>
                <GlassWindow
                    id={editor ? "scene-editor" : "preparation"}
                    title={title}
                    onClose={close}
                    onMinimize={() => minimize(true)}
                    onFocus={() => {}}
                    zIndex={1}
                    initialPosition={{ x: editor ? 72 : 8, y: 0 }}
                    initialSize={{ width: editor ? "min(820px,88vw)" : "min(720px,90vw)", height: "min(780px, calc(100dvh - 6rem))" }}
                    minSize={{ width: 360, height: 300 }}
                >
                    {children}
                </GlassWindow>
            </div>
            {mini && (
                <Button
                    className={`pointer-events-auto absolute left-3 max-w-[85vw] truncate ${editor ? "bottom-16" : "bottom-4"}`}
                    onClick={() => minimize(false)}
                >
                    Restaurar · {title}
                </Button>
            )}
        </div>,
        document.body,
    )
}

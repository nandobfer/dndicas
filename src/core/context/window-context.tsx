"use client"

import * as React from "react"
import { AnimatePresence, motion, useIsPresent } from "framer-motion"
import type { EntityRenderOptions } from "@/features/rules/components/entity-renderers"
import { WINDOW_OPEN_TOP, type WindowLayout } from "@/components/ui/glass-window-bounds"
import { createPortal } from "react-dom"
import type { WindowTarget } from "@/features/desktop/windows/coordinator"
import { DetachButton } from "@/features/desktop/windows/DetachButton"
import { useDetachable } from "@/features/desktop/windows/useDetachable"
import { PortalHostContext } from "./portal-host"
import { MINIMIZED_WINDOWS_HEIGHT_VAR, nextMinimizedOrder, useMinimizedWindows } from "./minimized-windows"

export type WindowInstance = {
    id: string
    title: string
    /** Não manter conteúdo privado durante a animação de saída. */
    privateContent?: boolean
    content: React.ReactNode
    entityId?: string
    entityType?: string
    item?: unknown
    renderOptions?: EntityRenderOptions
    zIndex: number
    initialPosition?: { x: number, y: number }
    /** Posição, tamanho manual e maximizado. A janela desmonta ao minimizar e volta como estava. */
    layout?: WindowLayout
    isMinimized?: boolean
    /** Lugar na barra de minimizadas. */
    minimizedOrder?: number
    initialSize?: { width: number | string, height: number | string }
    minSize?: { width: number, height: number }
    /** No aplicativo, a janela pode ir para outro monitor. */
    detach?: WindowTarget
}

interface WindowContextType {
    windows: WindowInstance[]
    addWindow: (window: Omit<WindowInstance, "id" | "zIndex"> & { id?: string }) => void
    removeWindow: (id: string) => void
    renameWindow: (id: string, title: string) => void
    bringToFront: (id: string) => void
    toggleMinimize: (id: string) => void
    updateLayout: (id: string, layout: WindowLayout) => void
}

const WindowContext = React.createContext<WindowContextType | undefined>(undefined)

export function WindowProvider({ children }: { children: React.ReactNode }) {
    const [windows, setWindows] = React.useState<WindowInstance[]>([])
    const [nextZIndex, setNextZIndex] = React.useState(10) // Lower base z-index

    const addWindow = React.useCallback((window: Omit<WindowInstance, "id" | "zIndex"> & { id?: string }) => {
        const targetId = window.id ?? Math.random().toString(36).substring(2, 9)
        setWindows((prev) => {
            const existing = prev.find((w) => w.id === targetId)
            if (existing) {
                return prev.map((w) => 
                    w.id === targetId 
                        ? { 
                            ...w, 
                            title: window.title,
                            content: window.content, 
                            isMinimized: false, 
                            zIndex: nextZIndex 
                          } 
                        : w
                )
            }
            const offset = prev.length * 30 // 30px offset per open window
            return [
                ...prev,
                { 
                    ...window, 
                    id: targetId, 
                    zIndex: nextZIndex,
                    // Só o X faz cascata: todas abrem na mesma altura, logo abaixo do header.
                    initialPosition: window.initialPosition ?? { x: 50 + offset, y: WINDOW_OPEN_TOP },
                    isMinimized: false
                }
            ]
        })
        setNextZIndex((prev) => prev + 1)
    }, [nextZIndex])

    const renameWindow = React.useCallback((id: string, title: string) => {
        setWindows((prev) => prev.map((w) => w.id === id ? { ...w, title } : w))
    }, [])

    const removeWindow = React.useCallback((id: string) => {
        setWindows((prev) => prev.filter((w) => w.id !== id))
    }, [])

    const toggleMinimize = React.useCallback((id: string) => {
        const minimizedOrder = nextMinimizedOrder()
        setWindows((prev) => prev.map((w) => 
            w.id === id ? { ...w, isMinimized: !w.isMinimized, minimizedOrder } : w
        ))
    }, [])

    const updateLayout = React.useCallback((id: string, layout: WindowLayout) => {
        setWindows((prev) => prev.map((w) => 
            w.id === id ? { ...w, layout } : w
        ))
    }, [])

    const bringToFront = React.useCallback((id: string) => {
        setWindows((prev) => {
            const window = prev.find((w) => w.id === id)
            if (!window || window.zIndex === nextZIndex - 1) return prev
            
            return prev.map((w) => 
                w.id === id ? { ...w, zIndex: nextZIndex } : w
            )
        })
        setNextZIndex((prev) => prev + 1)
    }, [nextZIndex])

    return (
        <WindowContext.Provider value={{ windows, addWindow, removeWindow, renameWindow, bringToFront, toggleMinimize, updateLayout }}>
            {children}
            {/* Camada das janelas (z-[48]): acima do header (z-40) e dos FABs (z-[45]), abaixo de popovers, tooltips e modais (z-50+). */}
            <div data-testid="glass-windows-layer" className="fixed inset-0 pointer-events-none z-[48]">
                <div className="relative w-full h-full">
                    <AnimatePresence>
                        {windows.map((window) => (
                            <WindowRenderer key={window.id} window={window} />
                        ))}
                    </AnimatePresence>
                </div>
            </div>

            <MinimizedWindowsBar windows={windows} onClose={removeWindow} onRestore={toggleMinimize} />
        </WindowContext.Provider>
    )
}

export function useWindows() {
    const context = React.useContext(WindowContext)
    if (!context) {
        throw new Error("useWindows must be used within a WindowProvider")
    }
    return context
}

/**
 * Barra única das janelas minimizadas: as do provider e as registradas por `useMinimizedWindow`, na ordem em que foram
 * minimizadas. Fica acima das janelas (z-[49]), para uma maximizada não a cobrir, e abaixo dos overlays (z-50+).
 */
function MinimizedWindowsBar({ windows, onClose, onRestore }: {
    windows: WindowInstance[]
    onClose: (id: string) => void
    onRestore: (id: string) => void
}) {
    const registered = useMinimizedWindows()
    const bar = React.useRef<HTMLDivElement>(null)
    const items = [
        ...windows.filter((w) => w.isMinimized).map((w) => ({
            key: `minimized-${w.id}`,
            order: w.minimizedOrder ?? 0,
            restore: () => onRestore(w.id),
            close: () => onClose(w.id),
            props: { id: w.id, title: w.title, item: w.item, entityType: w.entityType, renderOptions: w.renderOptions, privateContent: w.privateContent },
        })),
        ...registered.filter((w) => !w.hidden).map((w) => ({
            key: `registered-${w.id}`,
            order: w.order,
            restore: w.restore,
            close: w.close,
            props: { id: w.id, title: w.title },
        })),
    ].sort((a, b) => a.order - b.order)
    const filled = items.length > 0

    React.useLayoutEffect(() => {
        const element = bar.current
        if (!filled || !element) return
        const { style } = document.documentElement
        const publish = () => style.setProperty(MINIMIZED_WINDOWS_HEIGHT_VAR, `${Math.round(element.offsetHeight)}px`)
        publish()
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish)
        observer?.observe(element)
        return () => {
            observer?.disconnect()
            style.removeProperty(MINIMIZED_WINDOWS_HEIGHT_VAR)
        }
    }, [filled])

    return (
        <div ref={bar} data-testid="glass-windows-taskbar" className="fixed bottom-2 left-2 right-auto p-2 flex flex-wrap-reverse gap-2 pointer-events-none z-[49] items-end justify-start md:bottom-0 md:left-0">
            <AnimatePresence mode="popLayout">
                {items.map(({ key, restore, close, props }) => (
                    <motion.div
                        key={key}
                        layout
                        initial={{ opacity: 0, y: 20, scale: 0.8 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.8 }}
                        className="pointer-events-auto min-w-0 max-w-full"
                    >
                        <BarWindow {...props} zIndex={1} onClose={close} onFocus={() => {}} onMinimize={restore} isMinimized />
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    )
}

// Internal component for rendering each window
import { GlassWindow } from "@/components/ui/glass-window"

function BarWindow({ privateContent, ...props }: React.ComponentProps<typeof GlassWindow> & { privateContent?: boolean }) {
    const present = useIsPresent()
    return privateContent && !present ? null : <GlassWindow {...props} />
}

function WindowRenderer({ window }: { window: WindowInstance }) {
    const present = useIsPresent()
    if (window.isMinimized || (window.privateContent && !present)) return null
    return <OpenWindow window={window} />
}

const windowsLayer = () => document.querySelector("[data-testid=glass-windows-layer] > div") ?? document.body

function OpenWindow({ window }: { window: WindowInstance }) {
    const { removeWindow, bringToFront, toggleMinimize, updateLayout } = useWindows()
    const close = () => {
        detachable?.forget()
        removeWindow(window.id)
    }
    const detachable = useDetachable(window.detach, { title: window.title, close, home: windowsLayer })
    const content = (
        <GlassWindow
            framed={detachable?.detached}
            actions={detachable && <DetachButton window={detachable} title={window.title} />}
            id={window.id}
            title={window.title}
            zIndex={window.zIndex}
            onClose={close}
            onFocus={() => bringToFront(window.id)}
            onMinimize={() => toggleMinimize(window.id)}
            layout={window.layout}
            onLayoutChange={(layout) => updateLayout(window.id, layout)}
            item={window.item}
            entityType={window.entityType}
            renderOptions={window.renderOptions}
            initialPosition={window.initialPosition}
            isMinimized={false}
            initialSize={window.initialSize}
            minSize={window.minSize}
        >
            {window.content}
        </GlassWindow>
    )
    if (!detachable) return content
    // Na mesa, os menus continuam no `body`: a camada das janelas fica abaixo deles.
    return createPortal(<PortalHostContext.Provider value={detachable.detached ? detachable.host : null}>{content}</PortalHostContext.Provider>, detachable.host)
}

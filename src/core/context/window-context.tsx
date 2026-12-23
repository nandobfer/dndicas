"use client"

import * as React from "react"
import { AnimatePresence, motion } from "framer-motion"
import type { EntityRenderOptions } from "@/features/rules/components/entity-renderers"
import { WINDOW_OPEN_TOP, type WindowLayout } from "@/components/ui/glass-window-bounds"

export type WindowInstance = {
    id: string
    title: string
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
    initialSize?: { width: number | string, height: number | string }
    minSize?: { width: number, height: number }
}

interface WindowContextType {
    windows: WindowInstance[]
    addWindow: (window: Omit<WindowInstance, "id" | "zIndex"> & { id?: string }) => void
    removeWindow: (id: string) => void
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

    const removeWindow = React.useCallback((id: string) => {
        setWindows((prev) => prev.filter((w) => w.id !== id))
    }, [])

    const toggleMinimize = React.useCallback((id: string) => {
        setWindows((prev) => prev.map((w) => 
            w.id === id ? { ...w, isMinimized: !w.isMinimized } : w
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
        <WindowContext.Provider value={{ windows, addWindow, removeWindow, bringToFront, toggleMinimize, updateLayout }}>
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

            {/* Taskbar-like area for minimized windows */}
            <div data-testid="glass-windows-taskbar" className="fixed bottom-2 left-2 right-auto p-2 flex flex-wrap-reverse gap-2 pointer-events-none z-[48] items-end justify-start md:bottom-0 md:left-0 md:right-0">
                <AnimatePresence mode="popLayout">
                    {windows
                        .filter((w) => w.isMinimized)
                        .map((window) => (
                            <motion.div
                                key={`minimized-${window.id}`}
                                layout
                                initial={{ opacity: 0, y: 20, scale: 0.8 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 20, scale: 0.8 }}
                                className="pointer-events-auto shrink-0"
                            >
                                <GlassWindow
                                    id={window.id}
                                    title={window.title}
                                    zIndex={1}
                                    onClose={() => removeWindow(window.id)}
                                    onFocus={() => {}}
                                    onMinimize={() => toggleMinimize(window.id)}
                                    item={window.item}
                                    entityType={window.entityType}
                                    renderOptions={window.renderOptions}
                                    isMinimized={true}
                                />
                            </motion.div>
                        ))}
                </AnimatePresence>
            </div>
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

// Internal component for rendering each window
import { GlassWindow } from "@/components/ui/glass-window"

function WindowRenderer({ window }: { window: WindowInstance }) {
    const { removeWindow, bringToFront, toggleMinimize, updateLayout } = useWindows()
    
    if (window.isMinimized) return null

    return (
        <GlassWindow
            id={window.id}
            title={window.title}
            zIndex={window.zIndex}
            onClose={() => removeWindow(window.id)}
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
}

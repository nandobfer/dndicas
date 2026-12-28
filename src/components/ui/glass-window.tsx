"use client"

import * as React from "react"
import { animate, frame, motion, useMotionValue, useReducedMotion, useTransform, type MotionStyle, type MotionValue } from "framer-motion"
import { X, GripHorizontal, Maximize2, Minimize2, Minus } from "lucide-react"
import { WindowMotion } from "@/components/motion/window-motion"
import { GlassCard } from "./glass-card"
import { cn } from "@/core/utils"
import { renderEntity } from "@/features/rules/components/entity-renderers"
import type { EntityRenderOptions } from "@/features/rules/components/entity-renderers"
import {
    WINDOW_OPEN_TOP,
    clampWindowPosition,
    getHeaderBottom,
    getMaxWindowHeight,
    getWindowKeyboard,
    measureWindowArea,
    type WindowArea,
    type WindowEdge,
    type WindowLayout,
    type WindowSize,
} from "./glass-window-bounds"
import { EDGE_CURSOR, useWindowGesture } from "./use-window-gesture"

const MOBILE_BREAKPOINT = 768
const MOBILE_MARGIN = 12
const MOBILE_HEADER_HEIGHT = 64
const MOBILE_TOP_MARGIN = MOBILE_HEADER_HEIGHT + MOBILE_MARGIN

const MOBILE = {
    x: MOBILE_MARGIN,
    y: MOBILE_TOP_MARGIN,
    width: `calc(var(--safe-width) - ${MOBILE_MARGIN * 2}px)`,
    height: `calc(var(--safe-height) - ${MOBILE_TOP_MARGIN + MOBILE_MARGIN}px)`,
}
const DOCKED = { x: 8, y: 8, width: "calc(100% - 16px)", height: "calc(100% - var(--safe-top) - 16px)" }

interface GlassWindowProps {
    id: string
    title: string
    children?: React.ReactNode
    onClose: () => void
    onFocus: () => void
    /** Sem ele, a janela não tem botão de minimizar: confirmações e listas abertas por cima de outra janela. */
    onMinimize?: () => void
    /** Como a janela estava ao desmontar (minimizar). Lido só na montagem. */
    layout?: WindowLayout
    /** Posição, tamanho ou maximizado mudou, ao fim de cada gesto ou correção. */
    onLayoutChange?: (layout: WindowLayout) => void
    zIndex: number
    item?: unknown
    entityType?: string
    renderOptions?: EntityRenderOptions
    initialPosition?: { x: number, y: number }
    isMinimized?: boolean
    initialSize?: { width: number | string, height: number | string }
    minSize?: { width: number, height: number }
    /** Ocupa a camada onde está, em qualquer largura de tela. A mesa usa em telas pequenas, acima do dock. */
    docked?: boolean
    /** Controles próprios da janela, antes de minimizar. Marque os botões com `data-window-action`, ou o clique arrasta a janela. */
    actions?: React.ReactNode
}

const SPRING = { type: "spring", stiffness: 300, damping: 30 } as const

// 6 px para fora da janela. Para dentro, 2 px nas bordas e 8 px nos cantos de cima, para não cobrir os botões; os de baixo
// vão até a marca visual. Os cantos vêm depois e ficam por cima das bordas. No toque, os tamanhos estão no `globals.css`.
const RESIZE_HANDLES: Array<[WindowEdge, string]> = [
    ["n", "-top-1.5 inset-x-0 h-2"],
    ["s", "-bottom-1.5 inset-x-0 h-2"],
    ["e", "-right-1.5 inset-y-0 w-2"],
    ["w", "-left-1.5 inset-y-0 w-2"],
    ["nw", "-top-1.5 -left-1.5 size-3.5"],
    ["ne", "-top-1.5 -right-1.5 size-3.5"],
    ["sw", "-bottom-1.5 -left-1.5 size-6.5"],
    ["se", "-bottom-1.5 -right-1.5 size-6.5"],
]

const toCss = (value: number | string) => (typeof value === "number" ? `${value}px` : value)

const isHidden = (element: Element) => element.closest("[hidden]") !== null

/** Tamanho em px sem o `scale` da abertura, que entraria no `getBoundingClientRect`. */
function readSize(element: HTMLElement): WindowSize {
    const style = getComputedStyle(element)
    const width = Number.parseFloat(style.width)
    const height = Number.parseFloat(style.height)
    return {
        width: Number.isFinite(width) ? width : element.offsetWidth,
        height: Number.isFinite(height) ? height : element.offsetHeight,
    }
}

/** Quanto a janela vai medir com o tamanho pedido, sem contar a transição em andamento nem o teclado virtual. */
function measureSize(element: HTMLElement, size: { width: number | string, height: number | string }): WindowSize {
    const { width, height, maxHeight } = element.style
    element.style.width = toCss(size.width)
    // As regras do teclado no `globals.css` usam `!important`.
    element.style.setProperty("height", toCss(size.height), "important")
    element.style.setProperty("max-height", maxHeight, "important")
    const measured = readSize(element)
    element.style.width = width
    element.style.height = height
    element.style.maxHeight = maxHeight
    return measured
}

export function GlassWindow({ 
    title, 
    children, 
    onClose, 
    onFocus, 
    onMinimize,
    layout: savedLayout,
    onLayoutChange,
    zIndex, 
    item, 
    entityType, 
    renderOptions,
    initialPosition,
    isMinimized = false,
    initialSize,
    minSize,
    docked = false,
    actions
}: GlassWindowProps) {
    const windowRef = React.useRef<HTMLDivElement>(null)
    const [isNarrow, setIsNarrow] = React.useState(() => (
        typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT
    ))
    const isMobile = docked || isNarrow
    const mobile = docked ? DOCKED : MOBILE
    const isMobileMinimized = isMinimized && isMobile
    const isDesktopWindow = !isMinimized && !isMobile

    const [area, setArea] = React.useState<WindowArea>(() => measureWindowArea())
    // A janela abre abaixo do header; depois a pessoa pode levá-la para cima dele.
    const [headerBottom] = React.useState(() => getHeaderBottom())
    const [layout, setLayout] = React.useState<WindowLayout>(() => {
        if (savedLayout) return savedLayout
        const { x, y } = initialPosition ?? { x: 0, y: WINDOW_OPEN_TOP }
        return { position: { x, y: Math.max(y, headerBottom) }, maximized: false }
    })
    const isResizable = isDesktopWindow && !layout.maximized
    // Os tetos de 90vw e do fim do header são só da abertura: depois de um redimensionamento manual vale a área útil inteira.
    const openSize = {
        width: `min(${toCss(initialSize?.width ?? "min(450px, 35vw)")}, 90vw, var(--safe-width))`,
        height: `min(${toCss(initialSize?.height ?? "min(400px, 40vh)")}, ${getMaxWindowHeight(headerBottom)})`,
    }
    const size = layout.size ?? openSize
    const target = isMinimized
        ? { x: 0, y: 0, width: "auto", height: "auto" }
        : isMobile
            ? mobile
            : layout.maximized
                ? { x: area.left, y: area.top, width: area.right - area.left, height: area.bottom - area.top }
                : { ...layout.position, ...size }

    const x = useMotionValue(target.x)
    const y = useMotionValue(target.y)
    const width = useMotionValue<number | string>(target.width)
    const height = useMotionValue<number | string>(target.height)
    const cssY = useTransform(y, (value) => `${value}px`)
    /**
     * Topo e altura escolhidos com o teclado virtual cobrindo a janela. Só valem enquanto ele está aberto: ao fechar, ela
     * volta ao topo e à altura gravados.
     */
    const [isLifted, setIsLifted] = React.useState(false)
    const lift = React.useRef({ active: false, y: 0 })
    const liftY = useMotionValue("0px")
    const liftHeight = useMotionValue("0px")
    const reduced = useReducedMotion() ?? false

    const latest = React.useRef({ layout, openSize, isDesktopWindow, onLayoutChange })
    React.useLayoutEffect(() => {
        latest.current = { layout, openSize, isDesktopWindow, onLayoutChange }
    })
    /** Rolagem de antes de maximizar: a janela maior pode encurtá-la. */
    const scrolled = React.useRef<Array<[Element, number]>>([])

    const commit = React.useCallback((patch: Partial<WindowLayout>) => {
        const next = { ...latest.current.layout, ...patch }
        latest.current.layout = next
        setLayout(next)
        latest.current.onLayoutChange?.(next)
    }, [])

    const gesture = useWindowGesture({
        enabled: isResizable,
        min: { width: minSize?.width ?? 150, height: minSize?.height ?? 100 },
        begin: (edge) => {
            const element = windowRef.current!
            const keyboard = getWindowKeyboard()
            const area = measureWindowArea(element.parentElement, keyboard)
            const full = measureSize(element, size)
            const covered = keyboard > 0 && (isLifted || y.get() + full.height > area.bottom)
            // Retângulo que está na tela, mesmo no meio de uma transição. Ao mover, o tamanho vai direto ao final.
            const visible = readSize(element)
            const shown = edge ? visible : { width: full.width, height: covered ? visible.height : full.height }
            const top = covered ? Math.min(isLifted ? lift.current.y : y.get(), area.bottom - shown.height) : y.get()
            const rect = { x: x.get(), y: top, ...shown }
            lift.current = { active: covered, y: top }
            setIsLifted(covered)
            liftY.jump(`${top}px`)
            liftHeight.jump(`${shown.height}px`)
            width.jump(edge ? rect.width : size.width)
            height.jump(edge && !covered ? rect.height : size.height)
            if (covered) y.jump(layout.position.y)
            scrolled.current = []
            return { rect, area }
        },
        update: (rect, edge) => {
            x.jump(rect.x)
            if (edge) width.jump(rect.width)
            if (lift.current.active) {
                lift.current.y = rect.y
                liftY.jump(`${rect.y}px`)
                liftHeight.jump(`${rect.height}px`)
                return
            }
            y.jump(rect.y)
            if (edge) height.jump(rect.height)
        },
        finish: (rect, edge) => {
            const covered = lift.current.active
            const element = windowRef.current
            if (rect && element) commit({
                position: { x: rect.x, y: covered ? layout.position.y : rect.y },
                ...(edge && { size: { width: rect.width, height: covered ? measureSize(element, size).height : rect.height } }),
            })
            // A tela pode ter mudado durante o gesto, que não é interrompido por isso.
            refit()
        },
    })
    const { isActive } = gesture

    /** Mede a área útil e traz a janela de volta para dentro dela, gravando a posição corrigida. */
    const refit = React.useCallback(() => {
        const element = windowRef.current
        const { layout, openSize, isDesktopWindow } = latest.current
        if (!element || !isDesktopWindow || isActive() || isHidden(element)) return
        const next = measureWindowArea(element.parentElement)
        setArea((prev) => (
            prev.left === next.left && prev.right === next.right && prev.top === next.top && prev.bottom === next.bottom ? prev : next
        ))
        if (layout.maximized) return
        const position = clampWindowPosition(layout.position, measureSize(element, layout.size ?? openSize), next)
        if (position.x !== layout.position.x || position.y !== layout.position.y) commit({ position })
    }, [commit, isActive])

    // Ao abrir e ao voltar de minimizada, a janela já aparece no lugar, sem deslizar até ele.
    const settled = React.useRef(false)
    React.useLayoutEffect(() => {
        settled.current = false
        const frameId = window.requestAnimationFrame(() => { settled.current = true })
        return () => window.cancelAnimationFrame(frameId)
    }, [isMinimized])

    React.useLayoutEffect(refit, [refit, isDesktopWindow, layout, area])

    React.useLayoutEffect(() => {
        const element = windowRef.current
        if (!element || isActive()) return
        const still = reduced || !settled.current || isHidden(element)
        const from = readSize(element)
        const to = measureSize(element, target)
        // A rolagem só cabe de volta quando a largura e a altura chegaram ao destino.
        let resizing = 2
        const resized = () => {
            resizing--
            if (resizing || layout.maximized) return
            const restore = scrolled.current
            scrolled.current = []
            if (restore.length) frame.postRender(() => restore.forEach(([node, top]) => { node.scrollTop = top }))
        }
        const slide = (value: MotionValue<number> | MotionValue<number | string>, start: number, end: number, final: number | string, done?: () => void) => {
            const motionValue = value as MotionValue<number | string>
            const finish = () => {
                motionValue.jump(final)
                done?.()
            }
            if (still || Math.abs(start - end) < 0.5) return finish()
            motionValue.jump(start)
            animate(motionValue as MotionValue<number>, end, { ...SPRING, onComplete: finish })
        }
        slide(x, x.get(), target.x, target.x)
        slide(y, y.get(), target.y, target.y)
        slide(width, from.width, to.width, target.width, resized)
        slide(height, from.height, to.height, target.height, resized)
        // As dependências são os valores do destino: um novo render com os mesmos valores não mexe na janela.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [target.x, target.y, target.width, target.height])

    // Fechado o teclado, a próxima abertura parte da posição gravada, e não de onde a janela estava na anterior.
    React.useEffect(() => {
        if (!isLifted) return
        const observer = new MutationObserver(() => {
            if (!getWindowKeyboard()) setIsLifted(false)
        })
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-table-keyboard", "data-table-compact"] })
        return () => observer.disconnect()
    }, [isLifted])

    const toggleMaximized = () => {
        const element = windowRef.current
        if (!element) return
        if (!layout.maximized) {
            scrolled.current = Array.from(element.querySelectorAll("*"))
                .filter((node) => node.scrollTop > 0)
                .map((node) => [node, node.scrollTop])
            // Em px: o tamanho de abertura depende da tela, que pode mudar até restaurar.
            commit({ maximized: true, size: measureSize(element, size) })
        } else {
            // Quem rolou com a janela maximizada fica onde parou.
            scrolled.current = scrolled.current.filter(([node, top]) => (
                Math.abs(node.scrollTop - Math.min(top, node.scrollHeight - node.clientHeight)) <= 1
            ))
            commit({ maximized: false })
        }
    }

    React.useEffect(() => {
        const updateViewport = () => {
            setIsNarrow(window.innerWidth < MOBILE_BREAKPOINT)
            refit()
        }
        window.addEventListener("resize", updateViewport)
        // Também avisa quando a janela escondida (`hidden`) volta a aparecer.
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
            if (!width.isAnimating() && !height.isAnimating()) refit()
        })
        if (windowRef.current) observer?.observe(windowRef.current)
        return () => {
            window.removeEventListener("resize", updateViewport)
            observer?.disconnect()
        }
    }, [refit, width, height])

    // A posição inicial é comparada por valor: um novo render de quem abriu a janela não a tira do lugar.
    const openX = initialPosition?.x
    const openY = initialPosition?.y
    const opened = React.useRef({ x: openX, y: openY })
    React.useEffect(() => {
        if (openX === opened.current.x && openY === opened.current.y) return
        opened.current = { x: openX, y: openY }
        if (openX === undefined || openY === undefined || isActive()) return
        commit({ position: { x: openX, y: Math.max(openY, getHeaderBottom()) } })
    }, [openX, openY, commit, isActive])

    return (
        <WindowMotion>
        <motion.div
            ref={windowRef}
            data-glass-window
            data-window-lifted={isDesktopWindow && isLifted && !layout.maximized ? "" : undefined}
            data-maximized={isDesktopWindow && layout.maximized ? "" : undefined}
            role="group"
            aria-label={title}
            initial={isMinimized ? false : { scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={SPRING}
            style={{ 
                x,
                y,
                width,
                height,
                zIndex, 
                position: isMinimized ? "static" : "absolute",
                top: isMobile && !isMinimized ? 'var(--safe-top)' : undefined,
                maxWidth: isMobileMinimized ? "150px" : isMinimized ? "100%" : isMobile ? mobile.width : "100%",
                maxHeight: isMobileMinimized ? "32px" : isMinimized ? "40px" : isMobile ? mobile.height : getMaxWindowHeight(area.top),
                pointerEvents: "auto",
                // O teclado virtual da mesa sobe a janela pelo CSS, sem mudar a posição gravada.
                ...({ "--window-top": `${area.top}px`, "--window-y": cssY, "--window-lift-y": liftY, "--window-lift-height": liftHeight } as MotionStyle),
            }}
            onPointerDown={onFocus}
            className={cn("group", isMinimized && (isMobile ? "relative min-w-0" : "relative min-w-[120px]"))}
        >
            <GlassCard className={cn(
                "h-full border-white/20 shadow-2xl backdrop-blur-xl bg-black/40 flex flex-col overflow-hidden select-none active:select-none",
                isMobileMinimized ? "h-8 w-auto max-w-[150px] inline-flex" : isMinimized ? "h-10 w-auto max-w-full inline-flex" : "w-full"
            )}>
                {/* Header/Drag Handle */}
                <div 
                    data-window-handle
                    onPointerDown={(e) => gesture.start(e, null)}
                    className={cn(
                        "flex items-center justify-between border-b border-white/10 shrink-0 select-none bg-white/5",
                        isMobileMinimized ? "h-8 gap-1 px-2 py-1" : "p-2 pl-4",
                        isResizable ? "touch-none cursor-grab active:cursor-grabbing" : "cursor-default"
                    )}
                >
                    <div className="flex items-center gap-2 overflow-hidden flex-1">
                        <GripHorizontal className={cn("w-4 h-4 text-white/20", isMinimized && "hidden")} />
                        <span data-window-title className={cn(
                            "text-[10px] font-bold text-white/60 truncate uppercase tracking-widest leading-none pt-0.5",
                            isMobileMinimized && "max-w-[64px] text-[9px] tracking-wide"
                        )}>{title}</span>
                    </div>
                    <div data-window-actions className={cn("flex items-center gap-1 shrink-0", isMobileMinimized ? "ml-0" : "ml-2")}>
                        {!isMinimized && actions}
                        {onMinimize && (
                            <button 
                                type="button"
                                data-window-action
                                aria-label={`${isMinimized ? "Restaurar" : "Minimizar"} janela ${title}`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onMinimize();
                                }}
                                className={cn(
                                    "grid place-items-center rounded-md hover:bg-white/10 text-white/40 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:text-white",
                                    isMobileMinimized ? "p-0.5" : "p-1"
                                )}
                            >
                                {isMinimized ? <Maximize2 className={cn(isMobileMinimized ? "w-3 h-3" : "w-3.5 h-3.5")} /> : <Minus className="w-3.5 h-3.5" />}
                            </button>
                        )}
                        {isDesktopWindow && (
                            <button
                                type="button"
                                data-window-action
                                aria-label={layout.maximized ? `Restaurar tamanho da janela ${title}` : `Maximizar janela ${title}`}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    toggleMaximized()
                                }}
                                className="grid place-items-center rounded-md p-1 hover:bg-white/10 text-white/40 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:text-white"
                            >
                                {layout.maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                            </button>
                        )}
                        <button 
                            type="button"
                            data-window-action
                            aria-label={`Fechar janela ${title}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onClose();
                            }}
                            className={cn(
                                "grid place-items-center rounded-md hover:bg-red-500/20 text-white/40 hover:text-red-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:text-white",
                                isMobileMinimized ? "p-0.5" : "p-1"
                            )}
                        >
                            <X className={cn(isMobileMinimized ? "w-3 h-3" : "w-3.5 h-3.5")} />
                        </button>
                    </div>
                </div>

                {/* Content */}
                {!isMinimized && (
                    <div 
                        data-window-scroll
                        className="p-4 flex-1 overflow-y-auto glass-scrollbar pointer-events-auto"
                    >
                        <div className="h-full" onPointerDown={(e) => e.stopPropagation()}>
                            {item && entityType ? renderEntity(item, entityType, renderOptions) : children}
                        </div>
                    </div>
                )}

                {/* Marcas dos cantos: a alça fica fora do card, que recorta o que passa da borda. */}
                {isResizable && (
                    <>
                        <div data-window-mark="se" className="pointer-events-none absolute bottom-2 right-2 z-50 w-3 h-3 border-r-2 border-b-2 border-white/30 rounded-br-sm" />
                        <div data-window-mark="sw" className="pointer-events-none absolute bottom-2 left-2 z-50 w-3 h-3 border-l-2 border-b-2 border-white/30 rounded-bl-sm" />
                    </>
                )}
            </GlassCard>

            {/* Resize Handles */}
            {isResizable && RESIZE_HANDLES.map(([edge, className]) => (
                <div
                    key={edge}
                    data-window-resize={edge}
                    className={cn("absolute touch-none select-none", className)}
                    style={{ cursor: EDGE_CURSOR[edge] }}
                    onPointerDown={(e) => gesture.start(e, edge)}
                />
            ))}
        </motion.div>
        </WindowMotion>
    )
}

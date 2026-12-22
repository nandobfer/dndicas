"use client"

import * as React from "react"
import { MoreHorizontal, SquareArrowOutUpRight } from "lucide-react"
import { cn } from "@/core/utils"
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from "@/components/ui/glass-popover"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"

/** Quantos tooltips de entidade podem ficar abertos um dentro do outro. */
export const ENTITY_POPOVER_MAX_LEVELS = 3
const CLOSE_DELAY = 300
const LONG_PRESS = 500
const LONG_PRESS_SLOP = 10

const StackContext = React.createContext<readonly string[]>([])

interface EntityPopoverProps {
    /** Identidade da entidade (`Tipo:id`): evita reabrir dentro dela mesma. */
    entityKey: string
    /** Gatilho único, que recebe foco, eventos e ref. */
    children: React.ReactElement
    content: (state: { open: boolean; close: () => void }) => React.ReactNode
    /** Abre os detalhes. Sem ele, o clique abre o próprio tooltip. */
    onOpen?: () => void
    /** Usado no limite de níveis quando não há `onOpen`. */
    onLimit?: () => void
    /** Itens do menu contextual (`GlassDropdownMenuItem`). */
    menu?: React.ReactNode
    side?: "top" | "right" | "bottom" | "left"
    delayDuration?: number
    className?: string
}

/** Gatilho do primeiro nível aberto por último: tooltips e menus somem quando uma janela abre, ele continua na tela. */
let rootTrigger: HTMLElement | null = null
/** Quem deve receber o foco de volta quando a janela aberta agora fechar. */
export function focusOrigin(): HTMLElement | null {
    const active = document.activeElement
    if (active?.closest('[data-mention-interaction-surface^="entity"]')) return rootTrigger
    return active instanceof HTMLElement && active !== document.body ? active : rootTrigger
}

const isNativeControl = (element: Element) => element instanceof HTMLButtonElement || element instanceof HTMLAnchorElement
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), [tabindex='0']"

/**
 * Comportamento comum dos tooltips de entidade (catálogo e campanha): mouse passa o cursor, teclado foca e entra com a seta
 * para baixo, toque abre. Dá para explorar o conteúdo sem fechar e abrir outros dentro, até o limite de níveis; Escape fecha
 * um nível por vez e devolve o foco ao gatilho.
 */
export function EntityPopover({ entityKey, children, content, onOpen, onLimit, menu, side = "top", delayDuration = 300, className }: EntityPopoverProps) {
    const stack = React.useContext(StackContext)
    const blocked = stack.length >= ENTITY_POPOVER_MAX_LEVELS || stack.includes(entityKey)
    const [open, setOpen] = React.useState(false)
    const [menuOpen, setMenuOpen] = React.useState(false)
    const triggerRef = React.useRef<HTMLElement>(null)
    const contentRef = React.useRef<HTMLDivElement>(null)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const press = React.useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
    const touch = React.useRef(false)
    const skipClick = React.useRef(false)
    const restoreFocus = React.useRef(false)
    const enterContent = React.useRef(false)

    React.useEffect(() => {
        if ((open || menuOpen) && !stack.length) rootTrigger = triggerRef.current
    }, [open, menuOpen, stack])

    const clearTimer = () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
    }
    const clearPress = () => {
        if (press.current) clearTimeout(press.current.timer)
        press.current = null
    }
    React.useEffect(
        () => () => {
            clearTimer()
            clearPress()
        },
        [],
    )

    const show = (delay: number) => {
        clearTimer()
        if (blocked || menuOpen) return
        timer.current = setTimeout(() => setOpen(true), delay)
    }
    const hide = () => {
        clearTimer()
        // Quem está dentro pelo teclado não perde o tooltip porque o mouse saiu.
        timer.current = setTimeout(() => {
            if (!contentRef.current?.contains(document.activeElement)) setOpen(false)
        }, CLOSE_DELAY)
    }
    const close = () => {
        clearTimer()
        setOpen(false)
    }
    const details = () => {
        close()
        if (onOpen) onOpen()
        else if (blocked) onLimit?.()
        else setOpen(true)
    }
    const openMenu = () => {
        close()
        clearPress()
        if (menu) setMenuOpen(true)
    }
    const focusInside = () => (contentRef.current?.querySelector<HTMLElement>(FOCUSABLE) ?? contentRef.current)?.focus()

    const trigger: React.HTMLAttributes<HTMLElement> = {
        onMouseEnter: () => {
            if (!touch.current) show(delayDuration)
        },
        onMouseLeave: () => {
            if (!touch.current) hide()
        },
        onPointerDown: (event) => {
            touch.current = event.pointerType === "touch"
            skipClick.current = false
            if (!touch.current || !menu) return
            clearPress()
            press.current = {
                x: event.clientX,
                y: event.clientY,
                timer: setTimeout(() => {
                    skipClick.current = true
                    openMenu()
                }, LONG_PRESS),
            }
        },
        onPointerMove: (event) => {
            if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > LONG_PRESS_SLOP) clearPress()
        },
        onPointerUp: clearPress,
        onPointerCancel: clearPress,
        onDragStart: () => {
            clearPress()
            close()
        },
        onClick: (event) => {
            // O gatilho pode estar dentro de um card clicável ou de outro tooltip.
            event.stopPropagation()
            if (skipClick.current) {
                skipClick.current = false
                event.preventDefault()
                return
            }
            if (!onOpen && !blocked) return
            // Link com tecla modificadora continua abrindo em outra aba.
            if ((event.ctrlKey || event.metaKey || event.shiftKey) && event.currentTarget instanceof HTMLAnchorElement) return
            event.preventDefault()
            if (touch.current && !blocked) {
                clearTimer()
                setOpen(!open)
            } else details()
        },
        // O `keyup` do Tab chega ao elemento que acabou de receber o foco: o foco devolvido por um diálogo não reabre nada.
        onKeyUp: (event) => {
            if (event.key === "Tab" && event.target === event.currentTarget) show(0)
        },
        onKeyDown: (event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === "ArrowDown" && !blocked) {
                event.preventDefault()
                event.stopPropagation()
                clearTimer()
                if (open) focusInside()
                else {
                    enterContent.current = true
                    setOpen(true)
                }
            } else if ((event.key === "Enter" || event.key === " ") && !isNativeControl(event.currentTarget)) {
                event.preventDefault()
                event.stopPropagation()
                details()
            } else if (menu && (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) {
                event.preventDefault()
                event.stopPropagation()
                openMenu()
            }
        },
        ...(menu
            ? {
                  onContextMenu: (event: React.MouseEvent) => {
                      event.preventDefault()
                      event.stopPropagation()
                      openMenu()
                  },
              }
            : {}),
    }

    const nested = React.useMemo(() => [...stack, entityKey], [stack, entityKey])

    return (
        <>
            <GlassPopover
                open={open}
                onOpenChange={(next) => {
                    clearTimer()
                    if (!next || !blocked) setOpen(next)
                }}
            >
                <GlassPopoverTrigger asChild ref={triggerRef as React.Ref<HTMLButtonElement>} data-entity-trigger={entityKey} {...(trigger as React.HTMLAttributes<HTMLButtonElement>)}>
                    {children}
                </GlassPopoverTrigger>
                <GlassPopoverContent
                    ref={contentRef}
                    data-mention-interaction-surface="entity-preview"
                    side={side}
                    collisionPadding={8}
                    className={cn(
                        "w-[calc(100vw-2rem)] sm:w-auto max-w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[min(85dvh,var(--radix-popover-content-available-height,85dvh))] sm:max-h-[min(400px,var(--radix-popover-content-available-height,400px))] overflow-y-auto glass-scrollbar pointer-events-auto motion-reduce:animate-none motion-reduce:transition-none",
                        className,
                    )}
                    onMouseEnter={clearTimer}
                    onMouseLeave={() => {
                        if (!touch.current) hide()
                    }}
                    onOpenAutoFocus={(event) => {
                        event.preventDefault()
                        if (!enterContent.current) return
                        enterContent.current = false
                        focusInside()
                    }}
                    onEscapeKeyDown={() => {
                        const active = document.activeElement
                        restoreFocus.current = !active || active === document.body || Boolean(contentRef.current?.contains(active))
                    }}
                    onCloseAutoFocus={(event) => {
                        // Só o Escape devolve o foco; o clique fora deixa o foco no alvo clicado e o mouse não mexe nele.
                        event.preventDefault()
                        if (restoreFocus.current) triggerRef.current?.focus()
                        restoreFocus.current = false
                    }}
                    onWheel={(event) => event.stopPropagation()}
                    // Eventos do portal sobem pela árvore do React até o gatilho de cima (card clicável, item da lista).
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                        if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation()
                    }}
                    style={{ isolation: "isolate" }}
                >
                    {/* eslint-disable-next-line react-hooks/refs -- `close` só lê a ref quando é chamado, nunca durante a renderização */}
                    <StackContext.Provider value={nested}>{content({ open, close })}</StackContext.Provider>
                </GlassPopoverContent>
            </GlassPopover>
            {menu && (
                <EntityMenu open={menuOpen} onOpenChange={setMenuOpen} onClosed={() => triggerRef.current?.focus()} items={menu}>
                    <span aria-hidden className="pointer-events-none absolute bottom-0 left-0 h-0 w-0" />
                </EntityMenu>
            )}
        </>
    )
}

/** Menu de ações da entidade. `onClosed` recebe o foco quando o menu fecha sem que uma ação o tenha levado para outro lugar. */
export function EntityMenu({ open, onOpenChange, onClosed, items, children }: { open?: boolean; onOpenChange?: (open: boolean) => void; onClosed?: () => void; items: React.ReactNode; children: React.ReactElement }) {
    return (
        <GlassDropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
            <GlassDropdownMenuTrigger asChild>{children}</GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent
                align="start"
                collisionPadding={8}
                className="z-[110] min-w-52 motion-reduce:animate-none"
                data-mention-interaction-surface="entity-menu"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
                onCloseAutoFocus={(event) => {
                    if (!onClosed) return
                    event.preventDefault()
                    const active = document.activeElement
                    if (!active || active === document.body) onClosed()
                }}
            >
                {items}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

const ACTION = "inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-xs text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-11"

/** Rodapé do tooltip: os mesmos caminhos do clique e do botão direito, para toque e teclado. */
export function EntityPopoverActions({ onOpen, menu, close }: { onOpen?: () => void; menu?: React.ReactNode; close: () => void }) {
    if (!onOpen && !menu) return null
    return (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
            {onOpen && (
                <button
                    type="button"
                    className={ACTION}
                    onClick={() => {
                        close()
                        onOpen()
                    }}
                >
                    <SquareArrowOutUpRight className="size-3.5" aria-hidden /> Abrir
                </button>
            )}
            {menu && (
                <EntityMenu items={menu}>
                    <button type="button" className={ACTION}>
                        <MoreHorizontal className="size-3.5" aria-hidden /> Mais
                    </button>
                </EntityMenu>
            )}
        </div>
    )
}

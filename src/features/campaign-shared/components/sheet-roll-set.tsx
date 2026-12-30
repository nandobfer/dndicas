"use client"
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type Ref } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion"
import { Dices } from "lucide-react"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/opex/tooltip"
import { cn } from "@/core/utils"
import { onAnchorMove } from "@/features/rules/utils/anchor-move"
import { rarityColors } from "@/lib/config/colors"
import { inSight, placeRollSet, type RollSidePlace } from "../utils/roll-set-position"
import { SheetRollQuiet, type RollMode } from "./sheet-roll-context"

export const ROLL_BUTTON =
    "inline-flex items-center gap-1 rounded-md p-1 text-primary hover:bg-primary/20 aria-disabled:cursor-default aria-disabled:opacity-50"
/** Tolerância ao sair: com a ficha em escala, a borda entre dois botões cai no meio de um pixel. */
const LEAVE_MS = 80
const HOLD_MS = 400
const HOLD_SLACK = 8

const SIDES = {
    left: { mode: "disadvantage", hint: "Desvantagem", color: rarityColors.artifact },
    right: { mode: "advantage", hint: "Vantagem", color: rarityColors.uncommon },
} as const
type Side = keyof typeof SIDES
/** O que mantém o conjunto aberto: o ponteiro sobre ele, o foco do teclado ou um toque longo. */
type Opened = "pointer" | "focus" | "touch"
type Place = ReturnType<typeof placeRollSet> & { icon: number }

/** Repete na ficha o zoom por gesto feito sobre um lado, que fica fora dela. O Safari avisa a pinça do touchpad por eventos próprios. */
function repeatZoom(event: Event, target: Element) {
    event.preventDefault()
    if (event instanceof WheelEvent) return void target.dispatchEvent(new WheelEvent(event.type, event))
    const { scale, clientX, clientY } = event as Event & { scale: number; clientX: number; clientY: number }
    target.dispatchEvent(Object.assign(new Event(event.type, { bubbles: true, cancelable: true }), { scale, clientX, clientY }))
}

/** Só um conjunto aberto por vez: fecha o anterior. */
let closeOpened: (() => void) | undefined

function RollSide({
    side,
    place,
    icon,
    action,
    waiting,
    held,
    button,
    roll,
    close,
    zoom,
}: {
    side: Side
    place: RollSidePlace
    icon: number
    action: string
    waiting: boolean
    /** Aberto por toque: sem ponteiro parado, a dica fica sempre à vista. */
    held: boolean
    button: Ref<HTMLButtonElement>
    roll: (mode: RollMode) => void
    close: () => void
    zoom: (event: Event) => void
}) {
    const { mode, hint, color } = SIDES[side]
    const present = useIsPresent(),
        reduced = useReducedMotion()
    const [hovered, hover] = useState(false),
        [focused, focus] = useState(false)
    const area = useRef<HTMLDivElement>(null),
        latest = useRef({ close, zoom })
    useLayoutEffect(() => {
        latest.current = { close, zoom }
    })
    useEffect(() => {
        const element = area.current!
        const abort = new AbortController(),
            // Os ouvintes do React são passivos e não impedem o navegador de ampliar a página.
            active = { signal: abort.signal, passive: false }
        const zoom = (event: Event) => latest.current.zoom(event)
        element.addEventListener("wheel", (event) => (event.ctrlKey || event.metaKey ? zoom(event) : latest.current.close()), active)
        for (const name of ["gesturestart", "gesturechange"]) element.addEventListener(name, zoom, active)
        return () => abort.abort()
    }, [])
    const { wrapped, size, ...box } = place
    // Sai de trás da borda do dado. O recorte desse lado impede que ele passe por cima do botão do centro.
    const tucked = wrapped ? { opacity: 0 } : { opacity: 0, x: side === "left" ? box.width : -box.width }
    return (
        <Tooltip open={present && (held || hovered || focused)}>
            <TooltipTrigger asChild>
                <div
                    ref={area}
                    data-roll-side={side}
                    inert={!present}
                    className={cn("fixed z-[2] flex", side === "left" ? "justify-start" : "justify-end", wrapped === "below" ? "items-end" : "items-start", present ? "pointer-events-auto" : "pointer-events-none")}
                    style={{ ...box, clipPath: wrapped ? undefined : side === "left" ? "inset(-8px 0 -8px -8px)" : "inset(-8px -8px -8px 0)" }}
                >
                    <motion.button
                        ref={button}
                        type="button"
                        tabIndex={-1}
                        // Do tamanho do dado da ficha, inclusive no toque, onde os botões da janela têm no mínimo 44 px.
                        data-small-target
                        aria-label={`${hint}: rolar ${action}`}
                        aria-disabled={waiting || undefined}
                        initial={reduced ? false : tucked}
                        animate={{ opacity: 1, x: 0 }}
                        exit={reduced ? { opacity: 0 } : tucked}
                        transition={{ duration: reduced ? 0 : 0.2, ease: "easeOut" }}
                        className="inline-flex shrink-0 touch-manipulation select-none items-center justify-center bg-slate-950 outline-none hover:bg-[color-mix(in_srgb,currentColor_20%,var(--color-slate-950))] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current aria-disabled:cursor-default"
                        // Esperando, a cor apaga e o fundo continua opaco: `opacity` deixaria ver o texto de baixo.
                        style={{ width: size, height: size, borderRadius: size / 4, color: waiting ? `color-mix(in srgb, ${color} 50%, #020617)` : color }}
                        onPointerEnter={() => hover(true)}
                        onPointerLeave={() => hover(false)}
                        onFocus={(e) => focus(e.currentTarget.matches(":focus-visible"))}
                        onBlur={() => focus(false)}
                        onClick={(e) => {
                            e.stopPropagation()
                            roll(mode)
                        }}
                    >
                        <Dices size={icon} aria-hidden />
                    </motion.button>
                </div>
            </TooltipTrigger>
            <TooltipContent side="top" collisionPadding={8} className="pointer-events-none px-2 py-1 text-xs font-semibold motion-reduce:animate-none">
                {hint}
            </TooltipContent>
        </Tooltip>
    )
}

/**
 * O dado da ficha de personagem na mesa (DND-206). O do centro fica na ficha e não se move. Desvantagem e vantagem abrem aos lados, na
 * camada da janela: dentro da ficha, os cartões e a área rolável as cortariam. Regras: `aicontext/modules/campaign-combat.md`.
 */
export function RollSet({ action, waiting, roll }: { action: string; waiting: boolean; roll: (mode: RollMode) => void }) {
    const title = `Rolar ${action}`
    const quiet = useContext(SheetRollQuiet)
    const [opened, setOpened] = useState<Opened | null>(null),
        [place, setPlace] = useState<Place>(),
        [layer, setLayer] = useState<Element>()
    const center = useRef<HTMLButtonElement>(null),
        left = useRef<HTMLButtonElement>(null),
        right = useRef<HTMLButtonElement>(null)
    const buttons = { left, right }
    const leaving = useRef<ReturnType<typeof setTimeout>>(undefined),
        holding = useRef<ReturnType<typeof setTimeout>>(undefined)
    const press = useRef({ touch: false, held: false, x: 0, y: 0 }),
        /** O foco devolvido ao centro ao fechar não abre de novo. */
        silent = useRef(false),
        over = useRef(false),
        goal = useRef<Side>(undefined)

    /** Sem valor, o dado saiu da parte visível da ficha. */
    function measure(): Place | undefined {
        const button = center.current!,
            at = button.getBoundingClientRect(),
            view = button.closest("[data-window-scroll]")?.getBoundingClientRect()
        if (view && !inSight(at, view)) return
        const bounds = button.closest("[data-window-group]")?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
        return { ...placeRollSet(at, bounds, view), icon: button.firstElementChild!.getBoundingClientRect().width }
    }
    /** Falso quando não há onde abrir. */
    function show(by: Opened) {
        clearTimeout(leaving.current)
        const next = measure()
        if (!next) return false
        setLayer(center.current!.closest("[data-window-group]") ?? document.body)
        setPlace(next)
        setOpened(by)
        return true
    }
    function focusCenter() {
        silent.current = true
        center.current?.focus({ preventScroll: true })
        silent.current = false
    }
    function close() {
        clearTimeout(leaving.current)
        over.current = false
        if ([left, right].some(({ current }) => current && current === document.activeElement)) focusCenter()
        setOpened(null)
    }
    const follow = () => {
        const next = measure()
        if (next) setPlace(next)
        else close()
    }
    const live = useRef({ close, follow })
    useLayoutEffect(() => {
        live.current = { close, follow }
        const side = goal.current && buttons[goal.current].current
        if (!side) return
        goal.current = undefined
        side.focus({ preventScroll: true })
    })

    const open = opened !== null
    useEffect(() => {
        if (!open) return
        const mine = () => live.current.close()
        closeOpened?.()
        closeOpened = mine
        quiet?.(true)
        const outside = ({ target }: Event) => {
            const inside = target instanceof Element && (center.current?.contains(target) || [left, right].some(({ current }) => current?.parentElement?.contains(target)))
            if (!inside) mine()
        }
        const move = () => live.current.follow()
        const release = onAnchorMove(move)
        window.addEventListener("resize", move)
        document.addEventListener("pointerdown", outside, true)
        return () => {
            if (closeOpened === mine) closeOpened = undefined
            quiet?.(false)
            release()
            window.removeEventListener("resize", move)
            document.removeEventListener("pointerdown", outside, true)
        }
    }, [open, quiet])
    useEffect(
        () => () => {
            clearTimeout(leaving.current)
            clearTimeout(holding.current)
        },
        [],
    )

    const launch = (mode: RollMode) => {
        if (waiting) return
        roll(mode)
        if (opened === "touch") close()
    }
    const walk = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            if (!open) return
            e.preventDefault()
            e.stopPropagation()
            close()
            return
        }
        if (e.key === "Tab") {
            // Os lados ficam no fim da janela. O navegador parte do foco atual, então a ordem segue a partir do dado.
            if (e.target !== center.current) focusCenter()
            return
        }
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
        e.preventDefault()
        e.stopPropagation()
        const way = e.key === "ArrowLeft" ? "left" : "right"
        const at = e.target === left.current ? "left" : e.target === right.current ? "right" : null
        if (at === way) return
        if (at) return focusCenter()
        if (open) buttons[way].current?.focus({ preventScroll: true })
        // Os lados ainda vão montar: o foco espera por eles.
        if (opened !== "focus" && show("focus") && !open) goal.current = way
    }
    return (
        <span
            className="contents"
            onPointerEnter={({ pointerType }) => {
                if (pointerType === "touch") return
                over.current = true
                if (open) clearTimeout(leaving.current)
                else show("pointer")
            }}
            onPointerLeave={({ pointerType }) => {
                if (pointerType === "touch") return
                over.current = false
                clearTimeout(leaving.current)
                if (opened === "pointer") leaving.current = setTimeout(() => live.current.close(), LEAVE_MS)
            }}
            // No toque, a dica de cálculo em volta alternaria a cada toque no dado.
            onTouchStart={(e) => e.stopPropagation()}
            onKeyDown={walk}
            onBlur={({ relatedTarget }: FocusEvent) => {
                if (opened !== "focus" || [center, left, right].some(({ current }) => current && current === relatedTarget)) return
                // Com o ponteiro ainda sobre o conjunto, é ele que passa a mantê-lo aberto.
                if (over.current) setOpened("pointer")
                else close()
            }}
        >
            <button
                ref={center}
                type="button"
                aria-label={title}
                title={title}
                aria-disabled={waiting || undefined}
                aria-keyshortcuts="ArrowLeft ArrowRight"
                className={cn(ROLL_BUTTON, "touch-manipulation select-none [-webkit-touch-callout:none]")}
                onPointerDown={({ pointerType, clientX: x, clientY: y }) => {
                    press.current = { touch: pointerType === "touch", held: false, x, y }
                    clearTimeout(holding.current)
                    if (pointerType !== "touch") return
                    holding.current = setTimeout(() => {
                        press.current.held = true
                        show("touch")
                    }, HOLD_MS)
                }}
                onPointerMove={({ pointerType, clientX, clientY }: PointerEvent) => {
                    if (pointerType !== "touch") {
                        // O navegador pode não avisar a entrada quando o conjunto se fechou com o ponteiro parado sobre ele.
                        if (!open) {
                            over.current = true
                            show("pointer")
                        }
                    } else if (Math.hypot(clientX - press.current.x, clientY - press.current.y) > HOLD_SLACK) clearTimeout(holding.current)
                }}
                onPointerUp={() => clearTimeout(holding.current)}
                onPointerCancel={() => clearTimeout(holding.current)}
                onContextMenu={(e) => {
                    // O toque longo é do conjunto, e não do menu do navegador.
                    if (!press.current.touch) return
                    e.preventDefault()
                    e.stopPropagation()
                }}
                onFocus={(e) => {
                    // O clique e o toque também dão foco, mas só o teclado abre por ele.
                    if (!silent.current && e.currentTarget.matches(":focus-visible")) show("focus")
                }}
                onClick={(e) => {
                    e.stopPropagation()
                    // Soltar o dedo depois do toque longo não lança. Sem `detail`, o clique veio do teclado.
                    if (press.current.held && e.detail) {
                        press.current.held = false
                        return
                    }
                    launch("normal")
                }}
            >
                <Dices size={16} />
            </button>
            {layer &&
                place &&
                createPortal(
                    <TooltipProvider>
                        <AnimatePresence>
                            {open &&
                                (["left", "right"] as const).map((side) => (
                                    <RollSide
                                        key={side}
                                        side={side}
                                        place={place[side]}
                                        icon={place.icon}
                                        action={action}
                                        waiting={waiting}
                                        held={opened === "touch"}
                                        button={buttons[side]}
                                        roll={launch}
                                        close={close}
                                        zoom={(event) => repeatZoom(event, center.current!)}
                                    />
                                ))}
                        </AnimatePresence>
                    </TooltipProvider>,
                    layer,
                )}
        </span>
    )
}

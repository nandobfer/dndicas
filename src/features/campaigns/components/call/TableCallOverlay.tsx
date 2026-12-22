import { useContext, useRef, useState, useLayoutEffect } from "react"
import { GripHorizontal, ChevronUp, ChevronDown } from "lucide-react"
import { CallContext, useCall } from "./CampaignCallProvider"
import { CallParticipant } from "./CallParticipant"
import { arrange, clampCard, SMALL_HEIGHT, SMALL_TOUCH_HEIGHT } from "../../call/layout"
import { useTableLayout } from "../../hooks/useTableLayout"
export function TableCallOverlay() {
    const c = useContext(CallContext)
    return c?.snapshot && !c.prefs.hidden ? <Cards /> : null
}
function Cards() {
    const { people, prefs, set } = useCall()
    const { large } = useTableLayout(),
        low = large ? SMALL_TOUCH_HEIGHT : SMALL_HEIGHT
    const ref = useRef<HTMLDivElement>(null)
    const [{ w, h }, resize] = useState({ w: 0, h: 0 })
    const drag = useRef<{ x: number; y: number; id: string } | null>(null)
    const [moving, move] = useState<{ id: string; x: number; y: number }>()
    useLayoutEffect(() => {
        const el = ref.current!,
            head = el.parentElement!.querySelector("header")!
        const measure = () => {
            el.style.top = `${head.offsetTop + head.offsetHeight + 12}px`
            resize({ w: el.clientWidth, h: el.clientHeight })
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        observer.observe(head)
        return () => observer.disconnect()
    }, [])
    const cards = arrange(
        people.map((p) => p.member.id),
        prefs,
        w,
        h,
        low,
    )
    const overflow = cards.some((card) => card.overflow)
    return (
        <div ref={ref} className="pointer-events-none absolute inset-x-14 bottom-24 z-10 max-sm:left-12 max-sm:right-3" data-call-overlay>
            {w > 0 && h >= low && (
                <div
                    className={
                        overflow
                            ? "pointer-events-auto absolute right-0 h-full w-fit space-y-2 overflow-y-auto overscroll-contain px-1"
                            : "contents"
                    }
                >
                    {cards.map(({ id, x, y, width, height, small }) => {
                        const point = moving?.id === id ? moving : { x, y }
                        const action = `${small ? "Expandir" : "Recolher"} vídeo de ${people.find((p) => p.member.id === id)!.member.name}`
                        return (
                            <div
                                key={id}
                                className={`pointer-events-auto ${overflow ? "relative" : "absolute"} ${moving?.id === id ? "z-10" : "focus-within:z-10"}`}
                                style={{ width, height, ...(overflow ? {} : { left: point.x, top: point.y }) }}
                            >
                                <CallParticipant person={people.find((p) => p.member.id === id)!} small={small}>
                                    <div className={`absolute flex gap-1 ${small ? "right-8 top-1 [html[data-table-large]_&]:right-11 [html[data-table-large]_&]:top-0" : "inset-x-1 top-1 justify-between"}`}>
                                        {/* Recolhido, não cabe outro alvo de 44 px: no toque, expanda para arrastar. */}
                                        {!overflow && !(large && small) && (
                                            <div
                                                title="Arrastar vídeo"
                                                data-touch-target
                                                className="grid touch-none place-items-center cursor-grab rounded bg-black/60 p-1 active:cursor-grabbing"
                                                onPointerDown={(e) => {
                                                    if (e.button !== 0) return
                                                    e.preventDefault()
                                                    e.currentTarget.setPointerCapture(e.pointerId)
                                                    drag.current = { id, x: e.clientX - x, y: e.clientY - y }
                                                }}
                                                onPointerMove={(e) => {
                                                    const d = drag.current
                                                    if (d?.id === id)
                                                        move({
                                                            id,
                                                            ...clampCard({ x: e.clientX - d.x, y: e.clientY - d.y }, w, h, width, height),
                                                        })
                                                }}
                                                onPointerUp={() => {
                                                    if (moving?.id === id)
                                                        set({
                                                            ...prefs,
                                                            positions: { ...prefs.positions, [id]: { x: moving.x, y: moving.y } },
                                                        })
                                                    drag.current = null
                                                    move(undefined)
                                                }}
                                                onLostPointerCapture={() => {
                                                    drag.current = null
                                                    move(undefined)
                                                }}
                                            >
                                                <GripHorizontal className="size-4" />
                                            </div>
                                        )}
                                        <button
                                            aria-label={action}
                                            title={action}
                                            className="grid place-items-center rounded bg-black/70 p-1 hover:bg-primary"
                                            onClick={() => set({ ...prefs, small: { ...prefs.small, [id]: !small } })}
                                        >
                                            {small ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                                        </button>
                                    </div>
                                </CallParticipant>
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

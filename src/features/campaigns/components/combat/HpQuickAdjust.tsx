import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { GlassPopover, GlassPopoverAnchor, GlassPopoverContent } from "@/components/ui/glass-popover"
import { Input } from "@/components/ui/opex/input"
import { parseHpDelta } from "../../combat/hp-delta"
import { anchorBox, tokenBounds } from "../../tokens/geometry"
import type { View } from "../../tokens/schema"
import type { Control } from "../maps/MapViewport"
import { HpAdjust, type HpAdjusting } from "./CombatProvider"

type Props = {
    control: Control
    /** Lado da célula, em pixels do mapa. */
    size: number
    items: View[]
    /** Tokens como estão desenhados agora, com os arrastes em curso. */
    drawn: () => readonly View[] | undefined
}

/** Ajuste rápido de PV sobre o token, aberto pelo menu dele. */
export function HpQuickAdjust(props: Props) {
    const adjust = useContext(HpAdjust),
        target = adjust?.target,
        here = !!target && props.items.some((t) => t.id === target.token)
    useEffect(() => {
        if (target && !here) adjust?.close()
    }, [target, here, adjust])
    if (!adjust || !target || !here) return null
    return <Quick key={`${target.token}:${target.actor.id}`} {...props} adjust={adjust} target={target} />
}
function Quick({ control, size, items, drawn, adjust, target }: Props & { adjust: HpAdjusting; target: NonNullable<HpAdjusting["target"]> }) {
    const { actor, token } = target,
        hint = useId()
    const [text, write] = useState(""),
        [error, refuse] = useState(""),
        input = useRef<HTMLInputElement>(null),
        sent = useRef(false),
        /** Quem clicou fora já escolheu o próximo foco. */
        outside = useRef(false)
    const latest = useRef({ items, drawn, size })
    useLayoutEffect(() => {
        latest.current = { items, drawn, size }
    })
    const [anchor] = useState(() => {
        let last = new DOMRect()
        return {
            current: {
                getBoundingClientRect() {
                    const { items, drawn, size } = latest.current,
                        t = (drawn() ?? items).find((x) => x.id === token)
                    if (!t) return last
                    const { min, max } = tokenBounds(t, size),
                        { x, y, width, height } = anchorBox(control.toScreen(min), control.toScreen(max), control.element().getBoundingClientRect())
                    return (last = new DOMRect(x, y, width, height))
                },
            },
        }
    })
    function submit() {
        if (sent.current) return
        const change = parseHpDelta(text)
        if (!change) return refuse("Use o sinal e um número inteiro a partir de 1: -5 para dano, +5 para cura.")
        if (adjust.busy) return refuse("A mesa ainda confirma outra alteração. Tente de novo em instantes.")
        sent.current = true
        adjust.apply(change)
        adjust.close()
    }
    const { hp } = actor
    return (
        <GlassPopover open onOpenChange={(open) => !open && adjust.close()}>
            <GlassPopoverAnchor virtualRef={anchor} />
            <GlassPopoverContent
                side="top"
                sideOffset={8}
                collisionPadding={8}
                sticky="always"
                // O token anda sob o popover com o zoom, a câmera e o movimento, sem nenhum evento do DOM.
                updatePositionStrategy="always"
                aria-label={`Ajustar PV de ${actor.name}`}
                className="w-52 max-w-[calc(100vw-1rem)] motion-reduce:animate-none [&>div]:p-2.5"
                onOpenAutoFocus={(e) => {
                    e.preventDefault()
                    input.current?.focus()
                }}
                onPointerDownOutside={() => {
                    outside.current = true
                }}
                onCloseAutoFocus={(e) => {
                    e.preventDefault()
                    // Uma janela da mesa pode continuar aberta: o mapa só não recebe o foco se outro controle já o tomou.
                    const held = document.activeElement
                    if (!outside.current && (!held || held === document.body)) control.focus()
                }}
            >
                <div className="space-y-1.5 text-xs">
                    <p className="flex items-baseline gap-2">
                        <strong className="min-w-0 truncate">{actor.name}</strong>
                        {hp && (
                            <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
                                {`${hp.current}/${hp.max}`}
                                {hp.temp > 0 && ` · ${hp.temp} temp.`}
                            </span>
                        )}
                    </p>
                    {/* Texto, e não número: `type="number"` descarta o "+", e o teclado numérico do iPhone não tem os sinais. */}
                    <Input
                        ref={input}
                        type="text"
                        autoComplete="off"
                        enterKeyHint="done"
                        className="h-9 text-base"
                        placeholder="-5 ou +5"
                        aria-label={`Ajuste de PV de ${actor.name}`}
                        aria-invalid={!!error}
                        aria-describedby={hint}
                        value={text}
                        onChange={(e) => {
                            write(e.target.value)
                            refuse("")
                        }}
                        onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.nativeEvent.isComposing) return
                            e.preventDefault()
                            // O Enter que escolheu a ação no menu pode chegar aqui ainda pressionado.
                            if (!e.repeat) submit()
                        }}
                    />
                    <p id={hint} role={error ? "alert" : undefined} className={error ? "text-red-300" : "text-muted-foreground"}>
                        {error || "-5 dano · +5 cura · Enter aplica"}
                    </p>
                </div>
            </GlassPopoverContent>
        </GlassPopover>
    )
}

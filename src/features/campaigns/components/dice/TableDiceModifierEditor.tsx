import { useId, useLayoutEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { Dices } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { WindowMotion } from "@/components/motion/window-motion"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import { TextField } from "../window"
import type { Part } from "../../hooks/useCampaignDice"

export function TableDiceModifierEditor({ part, close, save }: { part?: Part; close: () => void; save: (p: Part) => void }) {
    const [value, set] = useState(part?.value ?? "+1"),
        [label, name] = useState(part?.label ?? "")
    const id = useId()
    const input = useRef<HTMLInputElement>(null)
    useLayoutEffect(() => {
        const trigger = document.activeElement
        input.current?.focus({ preventScroll: true })
        input.current?.select()
        return () => {
            if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
        }
    }, [])
    const n = Number(value),
        valid = /^[+-]?\d+$/.test(value) && Math.abs(n) <= 100
    const error = !valid ? "Use um número inteiro entre −100 e +100." : !n ? "Informe um valor diferente de zero." : ""
    const adjust = (v: number) => set((v > 0 ? "+" : "") + v)
    return (
        <WindowMotion>
        <motion.form
            aria-label="Modificador"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="pointer-events-auto absolute bottom-full left-1/2 z-30 mb-2 grid max-h-[min(50dvh,var(--editor-space))] w-80 max-w-full -translate-x-1/2 gap-3 overflow-auto overscroll-contain rounded-2xl border border-white/15 bg-slate-950/90 p-3 text-sm shadow-xl backdrop-blur-xl"
            onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === "Escape") close()
            }}
            onSubmit={(e) => {
                e.preventDefault()
                if (!error) save({ label: label.trim(), value: String(n) })
            }}
        >
            <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Dices className="size-4 text-primary" aria-hidden />
                {part ? "Editar modificador" : "Adicionar modificador"}
            </h2>
            <TextField label="Nome (opcional)" maxLength={60} value={label} onChange={(e) => name(e.target.value)} />
            <div className="space-y-1">
                <Label htmlFor={id} className="text-xs font-semibold">
                    Valor
                </Label>
                <div className="flex min-w-0 items-center gap-1">
                    <Button type="button" variant="outline" size="icon" aria-label="Diminuir" disabled={n <= -100} onClick={() => adjust((n || 0) - 1)}>
                        −
                    </Button>
                    <Input
                        id={id}
                        aria-invalid={!!error}
                        aria-describedby={error ? `${id}-error` : undefined}
                        className={`min-w-0 flex-1 text-center font-mono ${error ? "border-red-400" : ""}`}
                        ref={input}
                        inputMode="numeric"
                        value={value}
                        onChange={(e) => set(e.target.value)}
                    />
                    <Button type="button" variant="outline" size="icon" aria-label="Aumentar" disabled={n >= 100} onClick={() => adjust((n || 0) + 1)}>
                        +
                    </Button>
                    <Button type="button" variant="outline" size="icon" aria-label="Inverter sinal" onClick={() => adjust(-n || 0)}>
                        ±
                    </Button>
                </div>
                {error && (
                    <p id={`${id}-error`} role="alert" className="text-xs text-red-300">
                        {error}
                    </p>
                )}
            </div>
            <div role="group" aria-label="Valores prontos" className="grid grid-cols-6 gap-1">
                {[-5, -2, -1, 1, 2, 5].map((v) => (
                    <Button key={v} variant="ghost" size="sm" type="button" className="bg-white/5 px-0 tabular-nums" onClick={() => adjust(v)}>
                        {signedNumber(v)}
                    </Button>
                ))}
            </div>
            <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={close}>
                    Cancelar
                </Button>
                <Button type="submit" size="sm" disabled={!!error}>
                    {part ? "Salvar" : "Adicionar"}
                </Button>
            </div>
        </motion.form>
        </WindowMotion>
    )
}

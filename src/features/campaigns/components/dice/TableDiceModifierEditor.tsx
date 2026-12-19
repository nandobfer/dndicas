import { useLayoutEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { Button } from "@/components/ui/opex/button"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import type { Part } from "../../hooks/useCampaignDice"

export function TableDiceModifierEditor({ part, close, save }: { part?: Part; close: () => void; save: (p: Part) => void }) {
    const [value, set] = useState(part?.value ?? "+1"),
        [label, name] = useState(part?.label ?? "")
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
    const field = "min-w-0 rounded-lg border border-white/20 bg-white/10 p-2 text-sm"
    return (
        <motion.form
            aria-label="Modificador"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="pointer-events-auto absolute bottom-full left-1/2 z-30 mb-2 grid max-h-[min(50dvh,var(--editor-space))] w-80 max-w-full -translate-x-1/2 gap-2 overflow-auto overscroll-contain rounded-2xl border border-white/20 bg-slate-950/95 p-3 text-sm shadow-xl"
            onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === "Escape") close()
            }}
            onSubmit={(e) => {
                e.preventDefault()
                if (!error) save({ label: label.trim(), value: String(n) })
            }}
        >
            <strong>{part ? "Editar modificador" : "Adicionar modificador"}</strong>
            <input
                className={field}
                aria-label="Nome (opcional)"
                placeholder="Nome (opcional)"
                maxLength={60}
                value={label}
                onChange={(e) => name(e.target.value)}
            />
            <div className="flex min-w-0 items-center gap-1 [&_button]:px-3">
                <Button type="button" variant="ghost" aria-label="Diminuir" disabled={n <= -100} onClick={() => adjust((n || 0) - 1)}>
                    −
                </Button>
                <input
                    aria-invalid={!!error}
                    className={`${field} flex-1 text-center font-mono`}
                    ref={input}
                    aria-label="Valor"
                    inputMode="numeric"
                    value={value}
                    onChange={(e) => set(e.target.value)}
                />
                <Button type="button" variant="ghost" aria-label="Aumentar" disabled={n >= 100} onClick={() => adjust((n || 0) + 1)}>
                    +
                </Button>
                <Button type="button" variant="ghost" aria-label="Inverter sinal" onClick={() => adjust(-n || 0)}>
                    ±
                </Button>
            </div>
            {error && (
                <span role="alert" className="text-xs text-amber-200">
                    {error}
                </span>
            )}
            <div className="grid grid-cols-6 gap-1">
                {[-5, -2, -1, 1, 2, 5].map((v) => (
                    <Button key={v} variant="ghost" type="button" className="bg-white/10 px-0" onClick={() => adjust(v)}>
                        {signedNumber(v)}
                    </Button>
                ))}
            </div>
            <div className="flex justify-end gap-1">
                <Button type="button" variant="ghost" onClick={close}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={!!error}>
                    {part ? "Salvar" : "Adicionar"}
                </Button>
            </div>
        </motion.form>
    )
}

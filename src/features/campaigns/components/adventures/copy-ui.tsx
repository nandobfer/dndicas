"use client"

import { useId, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"

const FIRST = 12

/** Lista curta com título, que mostra o resto quando o mestre pede. */
export function RefList({ title, text, children }: { title: string; text?: string; children: ReactNode[] }) {
    const [all, showAll] = useState(false)
    const id = useId()
    const rows = all ? children : children.slice(0, FIRST)
    return (
        <section aria-labelledby={id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <h4 id={id} className="text-sm font-semibold text-white">
                {title} <span className="font-normal tabular-nums text-white/50">({children.length})</span>
            </h4>
            {text && <p className="text-xs text-white/60">{text}</p>}
            <ul className="grid gap-1.5 text-sm sm:grid-cols-2">{rows}</ul>
            {children.length > rows.length && (
                <Button type="button" size="sm" variant="ghost" onClick={() => showAll(true)}>
                    Mostrar mais {children.length - rows.length}
                </Button>
            )}
        </section>
    )
}
export function PlainRow({ label, note }: { label: string; note: string }) {
    return (
        <li className="min-w-0 break-words text-white/85">
            {label} <span className="text-xs text-white/50">{note}</span>
        </li>
    )
}
export function CheckRow({ label, note, checked, onChange }: { label: string; note: string; checked: boolean; onChange: (checked: boolean) => void }) {
    const id = useId()
    return (
        <li className="flex min-w-0 items-start gap-2">
            <Checkbox id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
            <label htmlFor={id} className="min-w-0 cursor-pointer break-words text-white/85">
                {label} <span className="text-xs text-white/50">{note}</span>
            </label>
        </li>
    )
}

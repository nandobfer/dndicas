"use client"

import { useId, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

/** Uma lista de apoio, fechada até o mestre pedir. */
export function Fold({ title, count, children }: { title: string; count: number; children: ReactNode }) {
    const [open, setOpen] = useState(false)
    const id = useId()
    return (
        <section aria-label={title} className="rounded-2xl border border-white/10 bg-white/[0.03]">
            <h4>
                <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded-2xl p-3 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    {title} <span className="tabular-nums text-white/50">{count}</span>
                    <ChevronDown aria-hidden className={cn("ml-auto size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
                </button>
            </h4>
            <div id={id} hidden={!open} className="px-3 pb-3">
                {open && children}
            </div>
        </section>
    )
}

import { useId, type ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import type { LucideIcon } from "lucide-react"
import { Switch } from "@/components/ui/opex/switch"

/** Linha com rótulo e interruptor; `hint` explica o estado ou o efeito. */
export function SwitchRow({ label, hint, value, set }: { label: string; hint?: string; value: boolean; set: (v: boolean) => void }) {
    const id = useId()
    return (
        <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-xs">
                <span>{label}</span>
                {hint && (
                    <p id={id} className="text-muted-foreground">
                        {hint}
                    </p>
                )}
            </div>
            <Switch
                role="switch"
                aria-label={label}
                aria-describedby={hint ? id : undefined}
                checked={value}
                onCheckedChange={set}
            />
        </div>
    )
}

/**
 * Grupo da janela de propriedades. Com `toggle`, o interruptor fica no cabeçalho e `details` só aparece ligado;
 * `children` continua sempre visível.
 */
export function InspectorSection({
    title,
    Icon,
    toggle,
    details,
    children,
}: {
    title: string
    Icon: LucideIcon
    toggle?: { label: string; value: boolean; set: (v: boolean) => void }
    details?: ReactNode
    children?: ReactNode
}) {
    const id = useId(),
        reduced = useReducedMotion()
    return (
        <section aria-labelledby={id} className="rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="flex min-h-6 items-center gap-2">
                <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                <h3 id={id} className="mr-auto text-sm font-semibold">
                    {title}
                </h3>
                {toggle && <Switch role="switch" aria-label={toggle.label} checked={toggle.value} onCheckedChange={toggle.set} />}
            </div>
            {children && <div className="mt-3 space-y-3">{children}</div>}
            <AnimatePresence initial={false}>
                {details && toggle?.value && (
                    <motion.div
                        key="details"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: reduced ? 0 : 0.2 }}
                        className="-mx-1 overflow-hidden px-1"
                    >
                        <div className="space-y-3 pb-1 pt-3">{details}</div>
                    </motion.div>
                )}
            </AnimatePresence>
        </section>
    )
}

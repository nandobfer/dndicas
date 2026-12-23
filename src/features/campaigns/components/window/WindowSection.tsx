import { useContext, useId, type ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import type { LucideIcon } from "lucide-react"
import { Switch } from "@/components/ui/opex/switch"
import { TokenFields } from "./fields"

/** Linha com rótulo e interruptor; `hint` explica o estado ou o efeito. */
export function SwitchRow({
    label,
    hint,
    value,
    set,
    disabled,
}: {
    label: string
    hint?: ReactNode
    value: boolean
    set: (v: boolean) => void
    disabled?: boolean
}) {
    const id = useId(),
        original = useContext(TokenFields)
    return (
        <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-xs">
                {original ? (
                    <span>{label}</span>
                ) : (
                    <label htmlFor={`${id}-switch`} className={disabled ? "opacity-60" : "cursor-pointer"}>
                        {label}
                    </label>
                )}
                {hint && (
                    <p id={id} className="text-muted-foreground">
                        {hint}
                    </p>
                )}
            </div>
            <Switch
                id={original ? undefined : `${id}-switch`}
                role="switch"
                aria-label={label}
                aria-describedby={hint ? id : undefined}
                checked={value}
                disabled={disabled}
                onCheckedChange={set}
            />
        </div>
    )
}

/**
 * Grupo das janelas da mesa. Com `toggle`, o interruptor fica no cabeçalho e `details` só aparece ligado;
 * `children` continua sempre visível.
 */
export function WindowSection({
    title,
    Icon,
    toggle,
    details,
    aside,
    children,
}: {
    title: string
    Icon: LucideIcon
    toggle?: { label: string; value: boolean; set: (v: boolean) => void; disabled?: boolean }
    details?: ReactNode
    /** Contagem, estado ou ação curta à direita do título. */
    aside?: ReactNode
    children?: ReactNode
}) {
    const id = useId(),
        reduced = useReducedMotion()
    return (
        <section aria-labelledby={id} className="rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="flex min-h-6 items-center gap-2">
                <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                <h3 id={id} className="mr-auto min-w-0 text-sm font-semibold">
                    {title}
                </h3>
                {aside}
                {toggle && (
                    <Switch
                        role="switch"
                        aria-label={toggle.label}
                        checked={toggle.value}
                        disabled={toggle.disabled}
                        onCheckedChange={toggle.set}
                    />
                )}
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

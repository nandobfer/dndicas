"use client"

import { useId, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Checkbox } from "@/core/ui/checkbox"

interface CheckboxFieldProps {
    checked: boolean
    onChange: (checked: boolean) => void
    disabled?: boolean
    /** Nome acessível, quando o texto ao lado não basta. */
    label?: string
    className?: string
    boxClassName?: string
    labelClassName?: string
    children: ReactNode
}

/** Caixa de seleção com texto clicável. O texto fica ao lado, e não em volta: dentro de um `<label>`, o clique na caixinha chega duas vezes e se desfaz. */
export function CheckboxField({ checked, onChange, disabled, label, className, boxClassName, labelClassName, children }: CheckboxFieldProps) {
    const id = useId()
    return (
        <div className={cn("flex items-center gap-2 text-sm", className)}>
            <Checkbox id={id} className={boxClassName} checked={checked} disabled={disabled} aria-label={label} onCheckedChange={onChange} />
            <label htmlFor={id} className={cn("min-w-0", !disabled && "cursor-pointer", labelClassName)}>
                {children}
            </label>
        </div>
    )
}

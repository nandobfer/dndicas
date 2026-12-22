import { useId } from "react"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"

/** Campo numérico com a unidade sempre à vista. Vazio vira `NaN`, que a validação recusa com mensagem. */
export function UnitField({
    label,
    unit,
    value,
    set,
    error,
    step = "any",
}: {
    label: string
    unit: string
    value: number
    set: (v: number) => void
    error?: string
    step?: number | "any"
}) {
    const id = useId()
    return (
        <div className="min-w-0 space-y-1">
            <Label htmlFor={id} className="text-xs font-semibold">
                {label}
            </Label>
            <div className="relative">
                <Input
                    id={id}
                    type="number"
                    step={step}
                    value={Number.isNaN(value) ? "" : value}
                    aria-invalid={!!error}
                    aria-describedby={error ? `${id}-unit ${id}-error` : `${id}-unit`}
                    className={`pr-14 ${error ? "border-destructive" : ""}`}
                    onChange={(e) => set(e.target.value === "" ? NaN : +e.target.value)}
                />
                <span
                    id={`${id}-unit`}
                    className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground"
                >
                    {unit}
                </span>
            </div>
            {error && (
                <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}

import { useState } from "react"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Slider } from "@/components/ui/opex/slider"
import { Checkbox } from "@/core/ui/checkbox"
import { gridSchema, type Grid, type Dimensions } from "../../maps/schema"

type Validation = { invalid: Record<string, string>; report: (label: string, text?: string) => void }
function Value({ label, value, change, invalid, report }: Validation & { label: string; value: number; change: (value: number) => boolean }) {
    const [text, type] = useState<string>()
    const error = invalid[label] !== undefined
    return (
        <label className="min-w-0 space-y-1">
            {label}
            <Input
                className="h-8 tabular-nums"
                inputMode="decimal"
                aria-label={label}
                aria-invalid={error}
                value={invalid[label] ?? text ?? String(+value.toFixed(7))}
                onBlur={() => type(undefined)}
                onChange={(e) => {
                    type(e.target.value)
                    const raw = e.target.value,
                        decimal = raw.trim().replace(",", ".")
                    const valid = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(decimal) && change(Number(decimal))
                    report(label, valid ? undefined : raw)
                }}
            />
            {error && (
                <span role="alert" className="block text-amber-300">
                    {label === "Rotação (°)"
                        ? "Use de −360 a 360°."
                        : label.startsWith("Deslocamento")
                          ? "Use um número entre −10 e 10 milhões."
                          : label === "Célula (px)"
                            ? "Use de 0,01 a 100.000 px."
                            : "Informe um valor positivo dentro dos limites."}
                </span>
            )}
        </label>
    )
}
export function GridSettings({
    grid: g,
    map,
    change,
    disabled,
    ...validation
}: Validation & { grid: Grid; map: Dimensions; change: (g: Grid) => void; disabled: boolean }) {
    const set = (v: Partial<Grid>) => {
        const next = gridSchema.safeParse({ ...g, ...v })
        if (next.success) change(next.data)
        return next.success
    }
    const [hex, type] = useState<string>()
    const cols = map.width / g.size,
        rows = map.height / g.size
    return (
        <fieldset disabled={disabled} className="space-y-4 text-xs">
            <OptionTabs
                aria-label="Grade"
                disabled={disabled}
                value={g.enabled ? "square" : "off"}
                options={[
                    { label: "Quadrada", value: "square" },
                    { label: "Sem grade", value: "off" },
                ]}
                onChange={(v) => set({ enabled: v === "square" })}
            />
            <div className="grid grid-cols-2 gap-2">
                <Value {...validation} label="Colunas" value={cols} change={(v) => v > 0 && set({ size: map.width / v })} />
                <Value {...validation} label="Linhas" value={rows} change={(v) => v > 0 && set({ size: map.height / v })} />
                <Value {...validation} label="Célula (px)" value={g.size} change={(size) => set({ size })} />
                <Value {...validation} label="Rotação (°)" value={g.rotation} change={(rotation) => set({ rotation })} />
                <Value {...validation} label="Deslocamento X" value={g.x} change={(x) => set({ x })} />
                <Value {...validation} label="Deslocamento Y" value={g.y} change={(y) => set({ y })} />
            </div>
            {[cols, rows].some((n) => Math.abs(n - Math.round(n)) > 0.000001) && (
                <p className="text-white/65">Há células parciais nas bordas. Ajuste X e Y para compensar margens.</p>
            )}
            <div className="flex items-center gap-2">
                Cor
                <input
                    aria-label="Cor da grade"
                    className="size-8 shrink-0 cursor-pointer bg-transparent"
                    type="color"
                    value={g.color}
                    onChange={(e) => {
                        set({ color: e.target.value })
                        validation.report("hex")
                    }}
                />
                <Input
                    aria-label="Hexadecimal"
                    aria-invalid={validation.invalid.hex !== undefined}
                    value={validation.invalid.hex ?? hex ?? g.color}
                    onBlur={() => type(undefined)}
                    onChange={(e) => {
                        type(e.target.value)
                        validation.report("hex", set({ color: e.target.value }) ? undefined : e.target.value)
                    }}
                />
            </div>
            {validation.invalid.hex !== undefined && (
                <p role="alert" className="text-amber-300">
                    Use o formato #FFFFFF.
                </p>
            )}
            <div>
                Opacidade · {Math.round(g.opacity * 100)}%
                <Slider
                    aria-label="Opacidade"
                    disabled={disabled}
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(g.opacity * 100)}
                    onChange={(v) => set({ opacity: v / 100 })}
                />
            </div>
            <h3 className="border-t border-white/10 pt-3 font-semibold uppercase tracking-wider text-primary">Medidas</h3>
            <OptionTabs
                disabled={disabled}
                aria-label="Unidade"
                value={g.unit}
                options={[
                    { value: "m", label: "Metros" },
                    { value: "ft", label: "Pés" },
                ]}
                onChange={(unit) => set({ unit, distance: unit === "ft" ? 5 : 1.5 })}
            />
            <Value {...validation} label="Distância por célula" value={g.distance} change={(distance) => set({ distance })} />
            <div className="space-y-2">
                Diagonal
                <OptionTabs
                    disabled={disabled}
                    size="xs"
                    aria-label="Diagonal"
                    value={g.diagonal}
                    options={[
                        { value: "simple", label: "Simples" },
                        { value: "alternating", label: "Alternada" },
                        { value: "euclidean", label: "Euclidiana" },
                    ]}
                    onChange={(diagonal) => set({ diagonal })}
                />
            </div>
            <label className="flex items-center gap-2">
                <Checkbox disabled={disabled || !g.enabled} checked={g.enabled && g.snap} onCheckedChange={(v) => set({ snap: v === true })} />
                Encaixar no centro da célula
            </label>
        </fieldset>
    )
}

import { useState } from "react"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Slider } from "@/components/ui/opex/slider"
import { Checkbox } from "@/core/ui/checkbox"
import type { Grid, Dimensions } from "../../maps/schema"

function Value({ label, value, change }: { label: string; value: number; change: (value: number) => void }) {
    const [text, type] = useState<string>()
    return (
        <label className="min-w-0 space-y-1">
            {label}
            <Input
                className="h-8 tabular-nums"
                inputMode="decimal"
                value={text ?? String(+value.toFixed(7))}
                onBlur={() => type(undefined)}
                onChange={(e) => {
                    type(e.target.value)
                    const n = Number(e.target.value.replace(",", "."))
                    if (e.target.value.trim() && Number.isFinite(n)) change(n)
                }}
            />
        </label>
    )
}
export function GridSettings({ grid: g, map, change, disabled }: { grid: Grid; map: Dimensions; change: (g: Grid) => void; disabled: boolean }) {
    const set = (v: Partial<Grid>) => change({ ...g, ...v })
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
                <Value label="Colunas" value={cols} change={(v) => v > 0 && set({ size: map.width / v })} />
                <Value label="Linhas" value={rows} change={(v) => v > 0 && set({ size: map.height / v })} />
                <Value label="Célula (px)" value={g.size} change={(size) => set({ size })} />
                <Value label="Rotação (°)" value={g.rotation} change={(rotation) => set({ rotation })} />
                <Value label="Deslocamento X" value={g.x} change={(x) => set({ x })} />
                <Value label="Deslocamento Y" value={g.y} change={(y) => set({ y })} />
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
                    onChange={(e) => set({ color: e.target.value })}
                />
                <Input
                    aria-label="Hexadecimal"
                    value={hex ?? g.color}
                    onBlur={() => type(undefined)}
                    onChange={(e) => {
                        type(e.target.value)
                        if (/^#[a-f\d]{6}$/i.test(e.target.value)) set({ color: e.target.value })
                    }}
                />
            </div>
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
            <Value label="Distância por célula" value={g.distance} change={(distance) => set({ distance })} />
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

import { SnapOptions, type SnapProps } from "./SnapOptions"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Grid } from "../../maps/schema"
import type { Options } from "../../tools/schema"
import { measureModes, measureTitles, type MeasureMode } from "../../tools/measurements"

const unitShort = (grid: Grid) => (grid.unit === "m" ? "m" : "ft")
export function MeasurementOptions({
    options,
    grid,
    onChange,
    snap,
    pinned,
    onPin,
}: {
    options: Options
    grid: Grid
    snap?: SnapProps
    onChange: (patch: Partial<Options>) => void
    pinned?: boolean
    onPin?: (value: boolean) => void
}) {
    const { touch } = useTableLayout()
    const unit = unitShort(grid),
        reachPresets = grid.unit === "m" ? [3, 6, 9] : [10, 20, 30],
        widthPresets = grid.unit === "m" ? [1, 2, 3] : [5, 10, 15],
        anglePresets = [30, 60, 90],
        numeric = (value: string, min: number, max: number) => {
            const n = Number(value)
            return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined
        }
    return (
        <section
            aria-label="Opções de medição"
            data-table-panel-of="options"
            className="pointer-events-auto absolute left-[var(--toolbar-space,4rem)] top-2 z-20 max-h-[calc(100%-2rem)] w-80 overflow-auto max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_2rem)] space-y-2 rounded-xl border border-white/15 bg-slate-950/85 p-2 text-xs text-white shadow-xl backdrop-blur-lg"
        >
            {snap && <SnapOptions {...snap} />}
            <div role="group" aria-label="Tipo de medição" className="flex flex-wrap gap-1">
                {measureModes.map((mode: MeasureMode) => (
                    <Button
                        key={mode}
                        size="sm"
                        variant={options.mode === mode ? "default" : "ghost"}
                        aria-pressed={options.mode === mode}
                        onClick={() => onChange({ mode })}
                    >
                        {measureTitles[mode]}
                    </Button>
                ))}
            </div>
            {onPin && (
                <label className="flex items-center gap-2">
                    <Checkbox checked={!!pinned} onCheckedChange={(v) => onPin(v === true)} />
                    Manter como desenho
                </label>
            )}
            {options.mode === "path" && (
                <p>{touch ? "Toque ou arraste até cada ponto e use Concluir" : "F adiciona um ponto · Backspace remove o último"}</p>
            )}
            {options.mode === "cone" && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Abertura</span>
                    {anglePresets.map((angle) => (
                        <Button
                            key={angle}
                            size="sm"
                            variant={options.angle === angle ? "default" : "ghost"}
                            onClick={() => onChange({ angle })}
                        >
                            {angle}°
                        </Button>
                    ))}
                    <label className="flex items-center gap-1">
                        °
                        <Input
                            aria-label="Abertura do cone em graus"
                            type="number"
                            className="h-7 w-16"
                            min={1}
                            max={360}
                            value={options.angle}
                            onChange={(e) => {
                                const v = numeric(e.target.value, 1, 360)
                                if (v !== undefined) onChange({ angle: v })
                            }}
                        />
                    </label>
                </div>
            )}
            {(options.mode === "cone" || options.mode === "radius") && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Alcance ({unit})</span>
                    {reachPresets.map((reach) => (
                        <Button
                            key={reach}
                            size="sm"
                            variant={options.range === reach ? "default" : "ghost"}
                            onClick={() => onChange({ range: options.range === reach ? 0 : reach })}
                        >
                            {reach} {unit}
                        </Button>
                    ))}
                    <Input
                        aria-label={`Alcance personalizado em ${unit}`}
                        type="number"
                        className="h-7 w-20"
                        min={0}
                        max={1000000}
                        step="any"
                        value={options.range}
                        onChange={(e) => {
                            const v = numeric(e.target.value, 0, 1000000)
                            if (v !== undefined) onChange({ range: v })
                        }}
                    />
                    <span className="text-muted-foreground">0 = pelo arraste</span>
                </div>
            )}
            {options.mode === "beam" && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Largura ({unit})</span>
                    {widthPresets.map((width) => (
                        <Button
                            key={width}
                            size="sm"
                            variant={options.width === width ? "default" : "ghost"}
                            onClick={() => onChange({ width })}
                        >
                            {width} {unit}
                        </Button>
                    ))}
                    <Input
                        aria-label={`Largura personalizada em ${unit}`}
                        type="number"
                        className="h-7 w-20"
                        min={0.01}
                        max={1000000}
                        step="any"
                        value={options.width}
                        onChange={(e) => {
                            const v = numeric(e.target.value, 0.01, 1000000)
                            if (v !== undefined) onChange({ width: v })
                        }}
                    />
                </div>
            )}
        </section>
    )
}

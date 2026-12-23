import { Circle, Minus, Pin, Route, Ruler, Square, Triangle, type LucideIcon } from "lucide-react"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Grid } from "../../maps/schema"
import type { Options } from "../../tools/schema"
import { measureModes, measureTitles, type MeasureMode } from "../../tools/measurements"
import { IconOptions, PresetField, SwitchRow, ToolPanel, WindowSection } from "../window"
import { SnapOptions, type SnapProps } from "./SnapOptions"

const icons: Record<MeasureMode, LucideIcon> = {
    ruler: Ruler,
    path: Route,
    cone: Triangle,
    radius: Circle,
    beam: Minus,
    area: Square,
}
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
    const metric = grid.unit === "m",
        unit = metric ? "m" : "ft",
        { mode } = options
    return (
        <ToolPanel title="Medição" label="Opções de medição" Icon={Ruler} returnsFocus>
            <WindowSection title="Tipo de medição" Icon={Ruler}>
                <IconOptions<MeasureMode>
                    label="Tipo de medição"
                    value={mode}
                    options={measureModes.map((value) => ({ value, label: measureTitles[value], Icon: icons[value] }))}
                    onChange={(mode) => onChange({ mode })}
                />
                {mode === "path" && (
                    <p className="text-xs text-muted-foreground">
                        {touch ? "Toque ou arraste até cada ponto e use Concluir." : "F adiciona um ponto · Backspace remove o último."}
                    </p>
                )}
            </WindowSection>
            {(mode === "cone" || mode === "radius" || mode === "beam") && (
                <WindowSection title="Dimensões" Icon={icons[mode]}>
                    {mode === "cone" && (
                        <PresetField
                            label="Abertura"
                            name="Abertura do cone"
                            presets={[30, 60, 90]}
                            unit="°"
                            min={1}
                            max={360}
                            value={options.angle}
                            set={(angle) => onChange({ angle })}
                        />
                    )}
                    {mode !== "beam" && (
                        <PresetField
                            label={mode === "radius" ? "Raio" : "Alcance"}
                            presets={metric ? [3, 6, 9] : [10, 20, 30]}
                            unit={unit}
                            min={0}
                            max={1000000}
                            clear={0}
                            hint="Com 0, o tamanho segue o arraste."
                            value={options.range}
                            set={(range) => onChange({ range })}
                        />
                    )}
                    {mode === "beam" && (
                        <PresetField
                            label="Largura"
                            presets={metric ? [1, 2, 3] : [5, 10, 15]}
                            unit={unit}
                            min={0.01}
                            max={1000000}
                            value={options.width}
                            set={(width) => onChange({ width })}
                        />
                    )}
                </WindowSection>
            )}
            {snap && <SnapOptions {...snap} />}
            {onPin && (
                <WindowSection title="Resultado" Icon={Pin}>
                    <SwitchRow
                        label="Manter como desenho"
                        hint="A medição continua no mapa depois de soltar."
                        value={!!pinned}
                        set={onPin}
                    />
                </WindowSection>
            )}
        </ToolPanel>
    )
}

import type { Options } from "../../tools/schema"
import { UnitField } from "../window"

export function MeasurementEditor({
    value,
    unit,
    save,
    disabled,
}: {
    value: Options
    unit: string
    save: (v: Options) => unknown
    disabled: boolean
}) {
    const field = (name: "width" | "angle" | "range", label: string, min: number, max = 1e6) => (
        <UnitField
            label={label}
            unit={name === "angle" ? "graus" : unit}
            min={min}
            max={max}
            commit="blur"
            disabled={disabled}
            value={value[name]}
            set={(n) => save({ ...value, [name]: n })}
        />
    )
    return (
        <>
            {value.mode === "cone" && field("angle", "Abertura", 1, 360)}
            {["cone", "radius"].includes(value.mode) && field("range", value.mode === "radius" ? "Raio" : "Alcance", 0)}
            {value.mode === "beam" && field("width", "Largura", 0.01)}
        </>
    )
}

import { Input } from "@/components/ui/opex/input"
import type { Options } from "../../tools/schema"
export function MeasurementEditor({ value, save, disabled }: { value: Options; save: (v: Options) => void; disabled: boolean }) {
    const field = (name: "width" | "angle" | "range", label: string, min: number, max = 1e6) => (
        <label className="flex items-center justify-between gap-2">
            {label}
            <Input
                className="w-24"
                type="number"
                min={min}
                max={max}
                step="any"
                disabled={disabled}
                defaultValue={value[name]}
                onBlur={(e) => {
                    const n = e.target.valueAsNumber
                    if (n >= min && n <= max && n !== value[name]) save({ ...value, [name]: n })
                    else e.target.value = String(value[name])
                }}
            />
        </label>
    )
    return (
        <>
            {value.mode === "cone" && field("angle", "Abertura (°)", 1, 360)}
            {["cone", "radius"].includes(value.mode) && field("range", value.mode === "radius" ? "Raio" : "Alcance", 0)}
            {value.mode === "beam" && field("width", "Largura", 0.01)}
        </>
    )
}

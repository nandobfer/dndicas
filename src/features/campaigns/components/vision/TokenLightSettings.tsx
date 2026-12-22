import { useId, useLayoutEffect } from "react"
import { Eye, Lightbulb } from "lucide-react"
import type { Control } from "../maps/MapViewport"
import type { Graph } from "../../barriers/schema"
import { resolveBlockingSegments } from "../../barriers/geometry"
import { spatialIndex } from "../../barriers/collision"
import { field } from "../../vision/geometry"
export type PreviewOptions = { control: Control | null; graph?: Graph; scale: number }
import { Checkbox } from "@/core/ui/checkbox"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Slider } from "@/components/ui/opex/slider"
import { presets, sightPresets } from "../../vision/presets"
import { light, sight, type Light, type Sight } from "../../vision/schema"
import type { View } from "../../tokens/schema"
import { same, switchLight, switchSight } from "../../tokens/inspector-draft"
import { InspectorSection, SwitchRow } from "../tokens/InspectorSection"
import { UnitField } from "../tokens/UnitField"
export function Toggle({ value, set, label }: { value: boolean; set: (v: boolean) => void; label: string }) {
    return (
        <label className="flex items-center gap-2">
            <Checkbox checked={value} onCheckedChange={(v) => set(v === true)} />
            {label}
        </label>
    )
}

/** Contorno tracejado, no mapa, do alcance da luz e da visão em edição, com a rotação do rascunho. */
export function useLightOutline(item: View, rotation: number, l: Light | undefined, s: Sight | undefined, preview?: PreviewOptions) {
    const { control, graph, scale } = preview ?? {}
    useLayoutEffect(() => {
        if (!control || !graph || !scale) return
        const tree = spatialIndex(resolveBlockingSegments(graph))
        const outlines: { path: Path2D; color: string }[] = []
        function outline(radius: number, beam: Light | Sight, color: string) {
            if (!radius || !beam.enabled) return
            const path = new Path2D()
            for (const p of field(item.position, radius * scale!, rotation + beam.direction, beam.angle, tree).polygon())
                path.lineTo(p.x, p.y)
            path.closePath()
            outlines.push({ path, color })
        }
        if (l && light.safeParse(l).success) {
            outline(l.bright, l, l.color)
            if (l.dim) outline(l.bright + l.dim, l, l.color)
        }
        if (s && !s.suspended && sight.safeParse(s).success) {
            outline(s.range, s, "#67e8f9")
            outline(Math.min(s.range, s.dark), s, "#d8b4fe")
        }
        if (!outlines.length) return
        return control.register("selection", (ctx, f) => {
            ctx.lineWidth = 2 / f.camera.zoom
            ctx.setLineDash([6 / f.camera.zoom, 4 / f.camera.zoom])
            for (const { path, color } of outlines) {
                ctx.strokeStyle = color
                ctx.stroke(path)
            }
        })
    }, [control, graph, scale, l, s, item, rotation])
}

function Presets<T extends Light | Pick<Sight, "range" | "dark">>({
    label,
    options,
    active,
    choose,
}: {
    label: string
    options: Record<string, T>
    active: (value: T) => boolean
    choose: (value: T) => void
}) {
    return (
        <div role="group" aria-label={label} className="flex flex-wrap gap-1">
            {Object.entries(options).map(([name, value]) => (
                <Button
                    type="button"
                    size="sm"
                    key={name}
                    variant={active(value) ? "default" : "secondary"}
                    aria-pressed={active(value)}
                    onClick={() => choose(value)}
                >
                    {name}
                </Button>
            ))}
        </div>
    )
}

type Errors = Record<string, string>
export function LightSettings({
    value: l,
    saved,
    set,
    unit,
    errors,
}: {
    value: Light
    saved: Light
    set: (v: Light) => void
    unit: "m" | "ft"
    errors: Errors
}) {
    const color = useId()
    return (
        <InspectorSection
            title="Luz"
            Icon={Lightbulb}
            toggle={{ label: "Emitir luz", value: l.enabled, set: (enabled) => set(switchLight(l, saved, enabled)) }}
            details={
                <>
                    <div className="grid grid-cols-2 gap-3">
                        <UnitField
                            label="Luz plena"
                            unit={unit}
                            value={l.bright}
                            error={errors["light.bright"]}
                            set={(bright) => set({ ...l, bright })}
                        />
                        <UnitField
                            label="Penumbra (além da plena)"
                            unit={unit}
                            value={l.dim}
                            error={errors["light.dim"]}
                            set={(dim) => set({ ...l, dim })}
                        />
                        <UnitField
                            label="Direção da luz"
                            unit="graus"
                            value={l.direction}
                            error={errors["light.direction"]}
                            set={(direction) => set({ ...l, direction })}
                        />
                        <UnitField
                            label="Abertura da luz"
                            unit="graus"
                            value={l.angle}
                            error={errors["light.angle"]}
                            set={(angle) => set({ ...l, angle })}
                        />
                    </div>
                    {errors.light && (
                        <p role="alert" className="text-xs text-destructive">
                            {errors.light}
                        </p>
                    )}
                    <div className="grid grid-cols-[5rem_1fr] items-end gap-3">
                        <div className="space-y-1">
                            <Label htmlFor={color} className="text-xs font-semibold">
                                Cor
                            </Label>
                            <Input
                                id={color}
                                type="color"
                                className="cursor-pointer p-1"
                                value={l.color}
                                onChange={(e) => set({ ...l, color: e.target.value })}
                            />
                        </div>
                        <div className="space-y-2 pb-1">
                            <span className="flex justify-between text-xs font-semibold">
                                Intensidade
                                <span className="tabular-nums text-muted-foreground">{Math.round(l.intensity * 100)}%</span>
                            </span>
                            <Slider
                                aria-label="Intensidade"
                                min={0}
                                max={100}
                                value={Math.round(l.intensity * 100)}
                                formatValue={(v) => `${v}%`}
                                onChange={(v) => set({ ...l, intensity: v / 100 })}
                            />
                        </div>
                    </div>
                </>
            }
        >
            <Presets
                label="Predefinidos de luz"
                options={presets(unit)}
                active={(v) => same(v, l)}
                choose={set}
            />
        </InspectorSection>
    )
}

export function SightSettings({
    value: s,
    saved,
    set,
    unit,
    errors,
    npc,
    member,
    responsible,
}: {
    value: Sight
    saved: Sight
    set: (v: Sight) => void
    unit: "m" | "ft"
    errors: Errors
    npc: boolean
    /** Participante que controla o token e o nome dele. */
    member?: string
    responsible?: string
}) {
    return (
        <InspectorSection
            title="Visão"
            Icon={Eye}
            toggle={{ label: "Visão habilitada", value: s.enabled, set: (enabled) => set(switchSight(s, saved, enabled)) }}
            details={
                <>
                    <div className="grid grid-cols-2 gap-3">
                        <UnitField
                            label="Alcance"
                            unit={unit}
                            value={s.range}
                            error={errors["sight.range"]}
                            set={(range) => set({ ...s, range })}
                        />
                        <UnitField
                            label="No escuro"
                            unit={unit}
                            value={s.dark}
                            error={errors["sight.dark"]}
                            set={(dark) => set({ ...s, dark })}
                        />
                        <UnitField
                            label="Direção do olhar"
                            unit="graus"
                            value={s.direction}
                            error={errors["sight.direction"]}
                            set={(direction) => set({ ...s, direction })}
                        />
                        <UnitField
                            label="Campo de visão"
                            unit="graus"
                            value={s.angle}
                            error={errors["sight.angle"]}
                            set={(angle) => set({ ...s, angle })}
                        />
                    </div>
                    {npc &&
                        (responsible ? (
                            <SwitchRow
                                label={`Autorizar visão de ${responsible}`}
                                value={!!member && s.member === member}
                                set={(yes) => set({ ...s, member: yes ? member : undefined })}
                            />
                        ) : (
                            <p className="text-xs text-muted-foreground">Delegue o NPC a um jogador para autorizar a visão.</p>
                        ))}
                    <SwitchRow label="Compartilhar com o grupo" value={s.shared} set={(shared) => set({ ...s, shared })} />
                    <SwitchRow
                        label="Suspender visão"
                        hint="A criatura deixa de ver sem perder os ajustes."
                        value={s.suspended}
                        set={(suspended) => set({ ...s, suspended })}
                    />
                </>
            }
        >
            <Presets
                label="Predefinidos de visão"
                options={sightPresets(unit)}
                active={(v) => s.enabled && s.range === v.range && s.dark === v.dark}
                choose={(v) => set({ ...s, ...v, enabled: true })}
            />
        </InspectorSection>
    )
}

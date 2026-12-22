import { SnapOptions, type SnapProps } from "./SnapOptions"
import { drawShortcuts } from "../../tools/shortcuts"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { useTableLayout } from "../../hooks/useTableLayout"
import { drawKinds, drawTitles, type DrawKind } from "../../drawings/geometry"
import type { ShapeStyle } from "../../tools/interaction"
import type { ToolMode } from "../../tools/shortcuts"

const palette = ["#ffffff", "#fbbf24", "#f472b6", "#fb7185", "#a78bfa", "#60a5fa", "#34d399", "#22d3ee"]
export function DrawingOptions({
    mode,
    drawKind,
    style,
    onKind,
    onChange,
    snap,
}: {
    mode: ToolMode
    drawKind: DrawKind
    style: ShapeStyle
    onKind: (kind: DrawKind) => void
    snap?: SnapProps
    onChange: (patch: Partial<ShapeStyle>) => void
}) {
    const { touch } = useTableLayout()
    const textOnly = mode === "text" || mode === "note",
        number = (value: string, min: number, max: number) => {
            const n = Number(value)
            return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined
        }
    return (
        <section
            aria-label="Opções de desenho"
            data-table-panel-of="options"
            className="pointer-events-auto absolute left-[var(--toolbar-space,4rem)] top-2 z-20 max-h-[calc(100%-2rem)] w-80 overflow-auto max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_2rem)] space-y-2 rounded-xl border border-white/15 bg-slate-950/85 p-2 text-xs text-white shadow-xl backdrop-blur-lg"
        >
            {snap && <SnapOptions {...snap} />}
            {!textOnly && (
                <div role="group" aria-label="Forma de desenho" className="flex flex-wrap gap-1">
                    {drawKinds.map((kind) => (
                        <Button
                            key={kind}
                            size="sm"
                            variant={drawKind === kind ? "default" : "ghost"}
                            aria-pressed={drawKind === kind}
                            title={`${drawTitles[kind]} (${Object.keys(drawShortcuts)
                                .find((k) => drawShortcuts[k] === kind)
                                ?.slice(-1)})`}
                            onClick={() => onKind(kind)}
                        >
                            {drawTitles[kind]}
                        </Button>
                    ))}
                </div>
            )}
            {mode === "draw" && drawKind === "polygon" && (
                <p>{touch ? "Toque ou arraste até cada vértice e use Concluir" : "F adiciona um vértice · Backspace remove o último"}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Cor</span>
                {palette.map((color) => (
                    <button
                        key={color}
                        type="button"
                        aria-label={`Cor ${color}`}
                        aria-pressed={style.color.toLowerCase() === color.toLowerCase()}
                        className="size-5 rounded-full border border-white/40 aria-pressed:ring-2 aria-pressed:ring-primary"
                        style={{ background: color }}
                        onClick={() => onChange({ color })}
                    />
                ))}
                <label className="flex items-center gap-1">
                    <span className="sr-only">Cor personalizada</span>
                    <Input
                        aria-label="Cor do desenho"
                        type="color"
                        className="h-7 w-10 p-0"
                        value={style.color}
                        onChange={(e) => onChange({ color: e.target.value })}
                    />
                </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {!textOnly && (
                    <>
                        <label className="flex items-center gap-1">
                            Espessura
                            <Input
                                aria-label="Espessura do traço"
                                type="number"
                                className="h-7 w-16"
                                min={1}
                                max={40}
                                value={style.stroke}
                                onChange={(e) => {
                                    const v = number(e.target.value, 1, 40)
                                    if (v !== undefined) onChange({ stroke: v })
                                }}
                            />
                        </label>
                        <label className="flex items-center gap-1">
                            Opacidade
                            <Input
                                aria-label="Opacidade do desenho"
                                type="number"
                                className="h-7 w-16"
                                min={0.1}
                                max={1}
                                step={0.05}
                                value={style.opacity}
                                onChange={(e) => {
                                    const v = number(e.target.value, 0.1, 1)
                                    if (v !== undefined) onChange({ opacity: v })
                                }}
                            />
                        </label>
                    </>
                )}
                {textOnly && (
                    <label className="flex items-center gap-1">
                        Tamanho do texto
                        <Input
                            aria-label="Tamanho do texto"
                            type="number"
                            className="h-7 w-16"
                            min={8}
                            max={128}
                            value={style.font}
                            onChange={(e) => {
                                const v = number(e.target.value, 8, 128)
                                if (v !== undefined) onChange({ font: v })
                            }}
                        />
                    </label>
                )}
                {!textOnly &&
                    (drawKind === "rect" ||
                        drawKind === "square" ||
                        drawKind === "circle" ||
                        drawKind === "ellipse" ||
                        drawKind === "polygon") && (
                        <label className="flex items-center gap-2">
                            <Checkbox
                                checked={style.fill}
                                onCheckedChange={(checked) => onChange({ fill: checked })}
                                aria-label="Preencher forma"
                            />
                            Preenchimento
                        </label>
                    )}
            </div>
        </section>
    )
}

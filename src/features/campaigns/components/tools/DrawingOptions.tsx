import { ArrowUpRight, Circle, Egg, Hexagon, Minus, Palette, PenTool, Pencil, RectangleHorizontal, Square, StickyNote, Type, type LucideIcon } from "lucide-react"
import { drawShortcuts } from "../../tools/shortcuts"
import { useTableLayout } from "../../hooks/useTableLayout"
import { drawKinds, drawTitles, type DrawKind } from "../../drawings/geometry"
import type { ShapeStyle } from "../../tools/interaction"
import type { ToolMode } from "../../tools/shortcuts"
import { ColorField, ExactSliderField, IconOptions, pixels, SwitchRow, ToolPanel, UnitField, WindowSection } from "../window"
import { SnapOptions, type SnapProps } from "./SnapOptions"

export const drawIcons: Record<DrawKind, LucideIcon> = {
    pen: PenTool,
    line: Minus,
    arrow: ArrowUpRight,
    rect: RectangleHorizontal,
    square: Square,
    circle: Circle,
    ellipse: Egg,
    polygon: Hexagon,
}
const fillable = new Set<string>(["rect", "square", "circle", "ellipse", "polygon"])
export const canFill = (kind: string) => fillable.has(kind)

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
    const textOnly = mode === "text" || mode === "note"
    const shortcut = (kind: DrawKind) =>
        Object.keys(drawShortcuts)
            .find((k) => drawShortcuts[k] === kind)
            ?.slice(-1)
    return (
        <ToolPanel
            title={mode === "text" ? "Texto" : mode === "note" ? "Anotação" : "Desenho"}
            label="Opções de desenho"
            Icon={mode === "text" ? Type : mode === "note" ? StickyNote : Pencil}
            returnsFocus
        >
            {!textOnly && (
                <WindowSection title="Forma" Icon={drawIcons[drawKind]}>
                    <IconOptions<DrawKind>
                        label="Forma de desenho"
                        value={drawKind}
                        options={drawKinds.map((value) => ({
                            value,
                            label: drawTitles[value],
                            Icon: drawIcons[value],
                            title: `${drawTitles[value]} (${shortcut(value)})`,
                        }))}
                        onChange={onKind}
                    />
                    {mode === "draw" && drawKind === "polygon" && (
                        <p className="text-xs text-muted-foreground">
                            {touch
                                ? "Toque ou arraste até cada vértice e use Concluir."
                                : "F adiciona um vértice · Backspace remove o último."}
                        </p>
                    )}
                </WindowSection>
            )}
            <WindowSection title="Aparência" Icon={Palette}>
                <ColorField label="Cor" name="Cor do desenho" value={style.color} set={(color) => onChange({ color })} />
                {textOnly ? (
                    <UnitField
                        label="Tamanho do texto"
                        unit="px"
                        min={8}
                        max={128}
                        commit="blur"
                        value={style.font}
                        set={(font) => onChange({ font })}
                    />
                ) : (
                    <>
                        <ExactSliderField
                            label="Espessura"
                            name="Espessura do traço"
                            min={1}
                            max={40}
                            step={1}
                            unit="px"
                            format={pixels}
                            value={style.stroke}
                            set={(stroke) => onChange({ stroke })}
                        />
                        <ExactSliderField
                            label="Opacidade"
                            name="Opacidade do desenho"
                            min={0.1}
                            unit="%"
                            scale={100}
                            value={style.opacity}
                            set={(opacity) => onChange({ opacity })}
                        />
                        {canFill(drawKind) && <SwitchRow label="Preencher forma" value={style.fill} set={(fill) => onChange({ fill })} />}
                    </>
                )}
            </WindowSection>
            {snap && <SnapOptions {...snap} />}
        </ToolPanel>
    )
}

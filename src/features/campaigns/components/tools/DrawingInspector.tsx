import { Eraser, Palette, Ruler, Shapes, StickyNote, Trash2, Type, Wrench, ZoomIn, ZoomOut } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { Drawing, Shape } from "../../drawings/schema"
import { drawTitles, scaleShape, type DrawKind } from "../../drawings/geometry"
import { AnimatedList, ColorField, ExactSliderField, pixels, SwitchRow, ToolPanel, UnitField, WindowFooter, WindowSection, WindowState } from "../window"
import { canFill, drawIcons } from "./DrawingOptions"
import { MeasurementEditor } from "./MeasurementEditor"

function kindTitle(shape: Shape) {
    if (shape.kind === "text") return "Texto"
    if (shape.kind === "note") return "Anotação"
    if (shape.kind === "measure") return "Medição"
    return drawTitles[shape.kind as DrawKind] ?? shape.kind
}
function kindIcon(shape: Shape) {
    if (shape.kind === "text") return Type
    if (shape.kind === "note") return StickyNote
    if (shape.kind === "measure") return Ruler
    return drawIcons[shape.kind as DrawKind] ?? Shapes
}

export function DrawingInspector({
    items,
    selectedId,
    members,
    memberId,
    owner,
    disabled,
    unit,
    onSelect,
    onEdit,
    onEditText,
    onDelete,
    onClearOwn,
    onClearAll,
}: {
    items: Drawing[]
    selectedId: string | null
    members: { id: string; name: string }[]
    memberId: string
    owner: boolean
    disabled: boolean
    /** Unidade da grade, para as medidas dos desenhos de medição. */
    unit: string
    onSelect: (id: string | null) => void
    /** Se devolver uma promessa, o valor digitado fica à vista até ela terminar. */
    onEdit: (item: Drawing, shape: Shape) => unknown
    onEditText: (item: Drawing) => void
    onDelete: (item: Drawing) => void
    onClearOwn: () => void
    onClearAll: () => void
}) {
    const selected = items.find((d) => d.id === selectedId),
        editable = selected && (owner || selected.author === memberId),
        ownCount = items.filter((d) => d.author === memberId).length,
        clearAll = owner && items.length > 0
    const authorName = (item: Drawing) =>
        (item.authorName ?? members.find((m) => m.id === item.author)?.name ?? "Participante") + (item.author === memberId ? " (você)" : "")
    return (
        <ToolPanel
            title="Desenhos e anotações"
            label="Desenhos da cena"
            Icon={Shapes}
            footer={
                (ownCount > 0 || clearAll) && (
                    <WindowFooter>
                        {ownCount > 0 && (
                            <Button size="sm" variant="secondary" disabled={disabled} onClick={onClearOwn}>
                                <Eraser aria-hidden />
                                Limpar meus desenhos
                            </Button>
                        )}
                        {clearAll && (
                            <Button size="sm" variant="destructive" disabled={disabled} onClick={onClearAll}>
                                <Trash2 aria-hidden />
                                Limpar todos os desenhos
                            </Button>
                        )}
                    </WindowFooter>
                )
            }
        >
            <WindowState
                empty={
                    !items.length && {
                        icon: Shapes,
                        title: "Nenhum desenho nesta cena.",
                        description: "Os desenhos, textos e anotações do mapa aparecem aqui.",
                    }
                }
            >
                <AnimatedList
                    label="Lista de desenhos"
                    className="max-h-52 space-y-1 overflow-y-auto overscroll-contain"
                    items={[...items].reverse()}
                    keyOf={(item) => item.id}
                >
                    {(item) => {
                        const Icon = kindIcon(item.shape)
                        return (
                            <button
                                type="button"
                                aria-pressed={item.id === selectedId}
                                className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-left text-xs outline-none transition-colors hover:border-white/25 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/20"
                                onClick={() => onSelect(item.id)}
                            >
                                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium">
                                        {kindTitle(item.shape)}
                                        {item.shape.text ? ` · ${item.shape.text.replace(/\s+/g, " ").slice(0, 28)}` : ""}
                                    </span>
                                    <span className="block truncate text-muted-foreground">{authorName(item)}</span>
                                </span>
                            </button>
                        )
                    }}
                </AnimatedList>
            </WindowState>
            {selected && (
                <WindowSection
                    key={selected.id}
                    title={kindTitle(selected.shape)}
                    Icon={kindIcon(selected.shape)}
                    aside={
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => onSelect(null)}>
                            Fechar seleção
                        </Button>
                    }
                >
                    <p className="text-xs text-muted-foreground">
                        Por {authorName(selected)} · revisão {selected.revision}
                    </p>
                    {selected.shape.text && <p className="whitespace-pre-wrap break-words">{selected.shape.text}</p>}
                    {!editable && (
                        <p role="status" className="text-xs text-muted-foreground">
                            Somente o autor ou o mestre pode editar este desenho.
                        </p>
                    )}
                </WindowSection>
            )}
            {selected && editable && (
                <Properties
                    key={`${selected.id}:edit`}
                    item={selected}
                    disabled={disabled}
                    unit={unit}
                    edit={(shape) => onEdit(selected, shape)}
                    editText={() => onEditText(selected)}
                    remove={() => onDelete(selected)}
                />
            )}
        </ToolPanel>
    )
}

function Properties({
    item,
    disabled,
    unit,
    edit,
    editText,
    remove,
}: {
    item: Drawing
    disabled: boolean
    unit: string
    edit: (shape: Shape) => unknown
    editText: () => void
    remove: () => void
}) {
    const { shape } = item,
        textual = shape.kind === "text" || shape.kind === "note"
    const patch = (changes: Partial<Shape>) => {
        const next = { ...shape, ...changes } as Shape
        if (JSON.stringify(shape) !== JSON.stringify(next)) return edit(next)
    }
    return (
        <>
            {shape.options && (
                <WindowSection title="Medidas" Icon={Ruler}>
                    <MeasurementEditor value={shape.options} unit={unit} save={(options) => patch({ options })} disabled={disabled} />
                </WindowSection>
            )}
            <WindowSection title="Aparência" Icon={Palette}>
                <ColorField
                    label="Cor"
                    name="Cor do desenho selecionado"
                    commit="blur"
                    value={shape.color}
                    disabled={disabled}
                    set={(color) => patch({ color })}
                />
                {!textual && (
                    <>
                        <ExactSliderField
                            label="Espessura"
                            name="Espessura do desenho selecionado"
                            min={1}
                            max={40}
                            step={1}
                            commit="end"
                            unit="px"
                            format={pixels}
                            value={shape.stroke}
                            disabled={disabled}
                            set={(stroke) => patch({ stroke })}
                        />
                        <ExactSliderField
                            label="Opacidade"
                            name="Opacidade do desenho selecionado"
                            min={0.1}
                            unit="%"
                            scale={100}
                            commit="end"
                            value={shape.opacity}
                            disabled={disabled}
                            set={(opacity) => patch({ opacity })}
                        />
                    </>
                )}
                {canFill(shape.kind) && (
                    <SwitchRow label="Preencher forma" value={shape.fill} disabled={disabled} set={(fill) => patch({ fill })} />
                )}
                <div className="grid grid-cols-1 gap-3 @[16rem]:grid-cols-2">
                    {textual && (
                        <UnitField
                            label="Tamanho do texto"
                            unit="px"
                            min={8}
                            max={128}
                            commit="blur"
                            value={shape.font}
                            disabled={disabled}
                            set={(font) => patch({ font })}
                        />
                    )}
                    <UnitField
                        label="Rotação"
                        unit="graus"
                        min={-360}
                        max={360}
                        commit="blur"
                        value={shape.rotation}
                        disabled={disabled}
                        set={(rotation) => patch({ rotation })}
                    />
                </div>
            </WindowSection>
            <WindowSection title="Ações" Icon={Wrench}>
                <div className="flex flex-wrap gap-2">
                    {textual && (
                        <Button size="sm" variant="secondary" disabled={disabled} onClick={editText}>
                            <Type aria-hidden />
                            Editar texto
                        </Button>
                    )}
                    {shape.points.length > 1 && (
                        <>
                            <Button size="sm" variant="secondary" disabled={disabled} onClick={() => edit(scaleShape(shape, 0.8))}>
                                <ZoomOut aria-hidden />
                                Reduzir
                            </Button>
                            <Button size="sm" variant="secondary" disabled={disabled} onClick={() => edit(scaleShape(shape, 1.25))}>
                                <ZoomIn aria-hidden />
                                Ampliar
                            </Button>
                        </>
                    )}
                    <Button size="sm" variant="destructive" disabled={disabled} onClick={remove}>
                        <Trash2 aria-hidden />
                        Remover desenho
                    </Button>
                </div>
            </WindowSection>
        </>
    )
}

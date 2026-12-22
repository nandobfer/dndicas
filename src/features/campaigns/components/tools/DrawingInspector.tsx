import { MeasurementEditor } from "./MeasurementEditor"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import type { Drawing, Shape } from "../../drawings/schema"
import { drawTitles, scaleShape, type DrawKind } from "../../drawings/geometry"

function kindTitle(shape: Shape) {
    if (shape.kind === "text") return "Texto"
    if (shape.kind === "note") return "Anotação"
    if (shape.kind === "measure") return "Medição"
    return drawTitles[shape.kind as DrawKind] ?? shape.kind
}

export function DrawingInspector({
    items,
    selectedId,
    members,
    memberId,
    owner,
    disabled,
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
    onSelect: (id: string | null) => void
    onEdit: (item: Drawing, shape: Shape) => void
    onEditText: (item: Drawing) => void
    onDelete: (item: Drawing) => void
    onClearOwn: () => void
    onClearAll: () => void
}) {
    const selected = items.find((d) => d.id === selectedId),
        selectedEditable = selected ? owner || selected.author === memberId : false,
        ownCount = items.filter((d) => d.author === memberId).length,
        authorName = (item: Drawing) => item.authorName ?? members.find((m) => m.id === item.author)?.name ?? "Participante",
        number = (value: string, min: number, max: number) => {
            const n = Number(value)
            return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined
        },
        patch = (item: Drawing, changes: Partial<Shape>) => {
            const next = { ...item.shape, ...changes } as Shape
            if (JSON.stringify(item.shape) !== JSON.stringify(next)) onEdit(item, next)
        }
    return (
        <section
            aria-label="Desenhos da cena"
            data-table-panel-of="options"
            className="pointer-events-auto absolute left-[var(--toolbar-space,4rem)] top-2 z-20 max-h-[calc(100%-2rem)] w-[min(320px,calc(100%_-_var(--toolbar-space,4rem)_-_3rem))] space-y-2 overflow-auto rounded-xl border border-white/15 bg-slate-950/90 p-2 text-xs text-white shadow-xl backdrop-blur-lg"
        >
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Desenhos e anotações</h2>
                {selectedId && (
                    <Button size="sm" variant="ghost" onClick={() => onSelect(null)}>
                        Fechar seleção
                    </Button>
                )}
            </div>
            {items.length === 0 ? (
                <p className="text-muted-foreground">Nenhum desenho nesta cena.</p>
            ) : (
                <ul aria-label="Lista de desenhos" className="space-y-1">
                    {[...items].reverse().map((item) => (
                        <li key={item.id}>
                            <button
                                type="button"
                                aria-pressed={item.id === selectedId}
                                className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 px-2 py-1 text-left hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary/15"
                                onClick={() => onSelect(item.id)}
                            >
                                <span className="truncate">
                                    {kindTitle(item.shape)}
                                    {item.shape.text ? ` · ${item.shape.text.replace(/\s+/g, " ").slice(0, 28)}` : ""}
                                </span>
                                <span className="shrink-0 text-muted-foreground">
                                    {authorName(item)}
                                    {item.author === memberId ? " (você)" : ""}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {selected && (
                <div className="space-y-2 rounded-lg border border-white/10 p-2">
                    <p className="text-muted-foreground">
                        {kindTitle(selected.shape)} por {authorName(selected)}
                        {selected.author === memberId ? " (você)" : ""} · revisão {selected.revision}
                    </p>
                    {selected.shape.text && <p className="whitespace-pre-wrap break-words">{selected.shape.text}</p>}
                    {!selectedEditable ? (
                        <p role="status">Somente o autor ou o mestre pode editar este desenho.</p>
                    ) : (
                        <>
                            {selected.shape.options && (
                                <MeasurementEditor
                                    key={selected.id + selected.revision}
                                    value={selected.shape.options}
                                    save={(options) => patch(selected, { options })}
                                    disabled={disabled}
                                />
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-1">
                                    Cor
                                    <Input
                                        aria-label="Cor do desenho selecionado"
                                        type="color"
                                        className="h-7 w-10 p-0"
                                        key={selected.id + selected.revision}
                                        defaultValue={selected.shape.color}
                                        disabled={disabled}
                                        onBlur={(e) => patch(selected, { color: e.target.value })}
                                    />
                                </label>
                                {selected.shape.kind === "text" || selected.shape.kind === "note" ? (
                                    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onEditText(selected)}>
                                        Editar texto
                                    </Button>
                                ) : (
                                    <>
                                        <label className="flex items-center gap-1">
                                            Espessura
                                            <Input
                                                aria-label="Espessura do desenho selecionado"
                                                type="number"
                                                className="h-7 w-16"
                                                min={1}
                                                max={40}
                                                key={selected.id + selected.revision}
                                                defaultValue={selected.shape.stroke}
                                                disabled={disabled}
                                                onBlur={(e) => {
                                                    const v = number(e.target.value, 1, 40)
                                                    if (v !== undefined) patch(selected, { stroke: v })
                                                }}
                                            />
                                        </label>
                                        <label className="flex items-center gap-1">
                                            Opacidade
                                            <Input
                                                aria-label="Opacidade do desenho selecionado"
                                                type="number"
                                                className="h-7 w-16"
                                                min={0.1}
                                                max={1}
                                                step={0.05}
                                                key={selected.id + selected.revision}
                                                defaultValue={selected.shape.opacity}
                                                disabled={disabled}
                                                onBlur={(e) => {
                                                    const v = number(e.target.value, 0.1, 1)
                                                    if (v !== undefined) patch(selected, { opacity: v })
                                                }}
                                            />
                                        </label>
                                    </>
                                )}
                            </div>
                            {(selected.shape.kind === "text" || selected.shape.kind === "note") && (
                                <label className="flex items-center gap-1">
                                    Tamanho do texto
                                    <Input
                                        aria-label="Tamanho do texto selecionado"
                                        type="number"
                                        className="h-7 w-16"
                                        min={8}
                                        max={128}
                                        key={selected.id + selected.revision}
                                        defaultValue={selected.shape.font}
                                        disabled={disabled}
                                        onBlur={(e) => {
                                            const v = number(e.target.value, 8, 128)
                                            if (v !== undefined) patch(selected, { font: v })
                                        }}
                                    />
                                </label>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-1">
                                    Rotação °
                                    <Input
                                        aria-label="Rotação do desenho selecionado"
                                        type="number"
                                        className="h-7 w-16"
                                        min={-360}
                                        max={360}
                                        key={selected.id + selected.revision}
                                        defaultValue={selected.shape.rotation}
                                        disabled={disabled}
                                        onBlur={(e) => {
                                            const v = number(e.target.value, -360, 360)
                                            if (v !== undefined) patch(selected, { rotation: v })
                                        }}
                                    />
                                </label>
                                {(selected.shape.kind === "rect" ||
                                    selected.shape.kind === "square" ||
                                    selected.shape.kind === "circle" ||
                                    selected.shape.kind === "ellipse" ||
                                    selected.shape.kind === "polygon") && (
                                    <label className="flex items-center gap-2">
                                        <Checkbox
                                            checked={selected.shape.fill}
                                            disabled={disabled}
                                            onCheckedChange={(checked) => patch(selected, { fill: checked })}
                                            aria-label="Preencher desenho selecionado"
                                        />
                                        Preenchimento
                                    </label>
                                )}
                            </div>
                            {selected.shape.points.length > 1 && (
                                <div className="flex gap-1">
                                    <Button size="sm" disabled={disabled} onClick={() => onEdit(selected, scaleShape(selected.shape, 0.8))}>
                                        Reduzir
                                    </Button>
                                    <Button
                                        size="sm"
                                        disabled={disabled}
                                        onClick={() => onEdit(selected, scaleShape(selected.shape, 1.25))}
                                    >
                                        Ampliar
                                    </Button>
                                </div>
                            )}
                            <Button size="sm" variant="destructive" disabled={disabled} onClick={() => onDelete(selected)}>
                                Remover desenho
                            </Button>
                        </>
                    )}
                </div>
            )}
            <div className="flex flex-wrap gap-1">
                {ownCount > 0 && (
                    <Button size="sm" variant="secondary" disabled={disabled} onClick={onClearOwn}>
                        Limpar meus desenhos
                    </Button>
                )}
                {owner && items.length > 0 && (
                    <Button size="sm" variant="destructive" disabled={disabled} onClick={onClearAll}>
                        Limpar todos os desenhos
                    </Button>
                )}
            </div>
        </section>
    )
}

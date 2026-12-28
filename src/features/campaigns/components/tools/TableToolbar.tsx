import { MousePointer2, Hand, Undo2, Redo2, Plus, Shapes, MapPin, Ruler, Pencil, Type, StickyNote, Megaphone, Layers } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { type Panel } from "../tokens/TokenToolbar"
import type { ToolMode } from "../../tools/shortcuts"
import { useEffect } from "react"
import { cell, largeCell, useToolbarGrid } from "../../hooks/useToolbarGrid"
import { useTableLayout } from "../../hooks/useTableLayout"
import { closeDock, offerDock } from "../../table/dock"
import type { TableTools } from "../../hooks/useTableTools"

/** Linha acima do primeiro botão de cada grupo; não ocupa célula da grade. */
const group = "relative before:absolute before:inset-x-1.5 before:-top-[3px] before:h-px before:bg-white/20"
const strip = (label: string) => label.replace(/ \(.*\)$/, "")
export function TableToolbar({
    extra,
    onTool,
    tools,
    focus,
    mode,
    open,
    undo,
    redo,
    disabled,
}: {
    tools: TableTools
    extra?: React.ReactNode
    onTool?: () => void
    focus?: () => void
    pan: boolean
    mode: (v: boolean) => void
    open: (v: Panel) => void
    undo?: () => void
    redo?: () => void
    disabled: boolean
}) {
    const items: {
        label: string
        Icon: typeof MapPin
        target: ToolMode
        ownerOnly?: boolean
    }[] = [
        { label: "Selecionar (V)", Icon: MousePointer2, target: "select" },
        { label: "Mover câmera (H)", Icon: Hand, target: "pan" },
        { label: "Apontar (P)", Icon: MapPin, target: "pointer" },
        { label: "Medir (R)", Icon: Ruler, target: "measure" },
        { label: "Desenhar (D)", Icon: Pencil, target: "draw" },
        { label: "Texto (T)", Icon: Type, target: "text" },
        { label: "Anotação (N)", Icon: StickyNote, target: "note" },
        { label: "Selecionar desenhos (E)", Icon: Shapes, target: "edit" },
        {
            label: "Chamar atenção (C)",
            Icon: Megaphone,
            target: "focus",
            ownerOnly: true,
        },
    ]
    const { compact, large } = useTableLayout(),
        size = large ? largeCell : cell
    const { ref, rows } = useToolbarGrid(size, compact)
    useEffect(() => {
        const withdraw = offerDock("tools")
        return () => {
            withdraw()
            closeDock("tools", "options")
        }
    }, [])
    return (
        <div
            role="toolbar"
            aria-label="Ferramentas da mesa"
            aria-orientation="vertical"
            ref={ref}
            style={{ gridTemplateRows: `repeat(${rows}, ${size}rem)` }}
            data-table-panel-of="tools"
            onClick={(e) => {
                focus?.()
                // Escolher devolve o mapa; desfazer e refazer se repetem com o painel aberto.
                const button = e.target instanceof Element && e.target.closest("button")
                if (compact && button && !button.hasAttribute("data-keep")) closeDock("tools")
            }}
            className="absolute left-[calc(var(--table-left,0px)_+_0.5rem)] top-[calc(var(--table-top,0px)_+_0.5rem)] z-20 grid grid-flow-col gap-1 rounded-2xl border border-white/15 bg-slate-950/80 p-1.5 text-white shadow-xl backdrop-blur-xl [&>button]:size-9 [&>button]:shrink-0 [&>button]:rounded-xl [&>button]:p-0"
        >
            {items
                .filter((item) => !item.ownerOnly || tools.owner)
                .map(({ label, Icon, target }) => {
                    const active = tools.mode === target
                    const caption = strip(label)
                    return (
                        <Button
                            key={target}
                            className={target === "pointer" ? group : ""}
                            size="sm"
                            variant={active ? "default" : "ghost"}
                            title={label}
                            aria-label={caption}
                            aria-pressed={active}
                            disabled={disabled}
                            onClick={() => {
                                onTool?.()
                                if (target === "select" || target === "pan") mode(!active && target === "pan")
                                else tools.setMode(active ? "select" : target)
                            }}
                        >
                            <Icon />
                        </Button>
                    )
                })}
            {extra}
            {tools.owner && (
                <Button
                    className={group}
                    variant="ghost"
                    title="Adicionar token"
                    aria-label="Adicionar token"
                    disabled={disabled}
                    onClick={() => open("library")}
                >
                    <Plus />
                </Button>
            )}
            <Button
                className={tools.owner ? "" : group}
                variant="ghost"
                title="Camadas"
                aria-label="Camadas"
                disabled={disabled}
                onClick={() => open("layers")}
            >
                <Layers />
            </Button>
            <Button
                className={group}
                variant="ghost"
                title="Desfazer (Ctrl+Z)"
                aria-label="Desfazer"
                data-keep
                disabled={disabled || !undo}
                onClick={undo}
            >
                <Undo2 />
            </Button>
            <Button data-keep variant="ghost" title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer" disabled={disabled || !redo} onClick={redo}>
                <Redo2 />
            </Button>
        </div>
    )
}

import { MousePointer2, Hand, Undo2, Redo2, Plus, Shapes, MapPin, Ruler, Pencil, Type, StickyNote, Megaphone, Layers } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { type Panel } from "../tokens/TokenToolbar"
import type { ToolMode } from "../../tools/shortcuts"
import type { TableTools } from "../../hooks/useTableTools"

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
    return (
        <div
            role="toolbar"
            aria-label="Ferramentas da mesa"
            aria-orientation="vertical"
            onClick={() => focus?.()}
            className="absolute left-2 top-2 z-20 flex max-h-[calc(100%-1rem)] flex-col items-center gap-1 overflow-y-auto rounded-2xl border border-white/15 bg-slate-950/80 p-1.5 text-white shadow-xl backdrop-blur-xl [scrollbar-width:thin] [&>button]:size-9 [&>button]:shrink-0 [&>button]:rounded-xl [&>button]:p-0"
        >
            {items
                .filter((item) => !item.ownerOnly || tools.owner)
                .map(({ label, Icon, target }) => {
                    const active = tools.mode === target
                    const caption = strip(label)
                    return (
                        <Button
                            key={target}
                            className={target === "pointer" ? "mt-1 border-t border-white/20" : ""}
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
            <span className="my-0.5 h-px w-7 shrink-0 bg-white/20" />
            {tools.owner && (
                <Button
                    variant="ghost"
                    title="Adicionar token"
                    aria-label="Adicionar token"
                    disabled={disabled}
                    onClick={() => open("library")}
                >
                    <Plus />
                </Button>
            )}
            <Button variant="ghost" title="Camadas" aria-label="Camadas" disabled={disabled} onClick={() => open("layers")}>
                <Layers />
            </Button>
            <span className="my-0.5 h-px w-7 shrink-0 bg-white/20" />
            <Button variant="ghost" title="Desfazer (Ctrl+Z)" aria-label="Desfazer" disabled={disabled || !undo} onClick={undo}>
                <Undo2 />
            </Button>
            <Button variant="ghost" title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer" disabled={disabled || !redo} onClick={redo}>
                <Redo2 />
            </Button>
        </div>
    )
}

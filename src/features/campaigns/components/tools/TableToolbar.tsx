import { MapPin, Ruler, Pencil, Type, StickyNote, Megaphone, Layers } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { TokenToolbar, type Panel } from "../tokens/TokenToolbar"
import type { ToolMode } from "../../tools/shortcuts"
import type { TableTools } from "../../hooks/useTableTools"

const strip = (label: string) => label.replace(/ \(.*\)$/, "")
export function TableToolbar({
    tools,
    pan,
    mode,
    open,
    undo,
    redo,
    disabled,
}: {
    tools: TableTools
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
        { label: "Apontar (P)", Icon: MapPin, target: "pointer" },
        { label: "Medir (R)", Icon: Ruler, target: "measure" },
        { label: "Desenhar (D)", Icon: Pencil, target: "draw" },
        { label: "Texto (T)", Icon: Type, target: "text" },
        { label: "Anotação (N)", Icon: StickyNote, target: "note" },
        { label: "Selecionar desenhos (E)", Icon: Layers, target: "edit" },
        {
            label: "Chamar atenção (C)",
            Icon: Megaphone,
            target: "focus",
            ownerOnly: true,
        },
    ]
    const extra = (
        <>
            <span className="mx-0.5 h-6 w-px bg-white/20" aria-hidden />
            {items
                .filter((item) => !item.ownerOnly || tools.owner)
                .map(({ label, Icon, target }) => {
                    const active = tools.mode === target
                    const caption = strip(label)
                    return (
                        <Button
                            key={target}
                            size="sm"
                            variant={active ? "default" : "ghost"}
                            title={label}
                            aria-label={caption}
                            aria-pressed={active}
                            disabled={disabled}
                            onClick={() => tools.setMode(active ? "select" : target)}
                        >
                            <Icon />
                        </Button>
                    )
                })}
        </>
    )
    return (
        <TokenToolbar
            owner={tools.owner}
            pan={pan}
            tokenMode={tools.mode === "select" ? "select" : tools.mode === "pan" ? "pan" : null}
            mode={mode}
            open={open}
            undo={undo}
            redo={redo}
            disabled={disabled}
            extra={extra}
        />
    )
}

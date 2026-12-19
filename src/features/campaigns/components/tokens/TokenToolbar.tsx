import { Hand, MousePointer2, Plus, Layers, Undo2, Redo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
export type Panel = "library" | "layers" | "inspect"
export function TokenToolbar({
    owner,
    pan,
    mode,
    open,
    undo,
    redo,
    disabled,
}: {
    owner: boolean
    pan: boolean
    mode: (v: boolean) => void
    open: (v: Panel) => void
    undo?: () => void
    redo?: () => void
    disabled: boolean
}) {
    return (
        <div
            role="toolbar"
            aria-label="Tokens"
            className="absolute left-2 top-2 flex max-w-[calc(100%-6rem)] flex-wrap gap-0.5 rounded-xl border border-white/15 bg-slate-950/80 p-1 text-white shadow-lg backdrop-blur-lg"
        >
            {[
                { label: "Selecionar", Icon: MousePointer2, click: () => mode(false), active: !pan },
                { label: "Mover câmera", Icon: Hand, click: () => mode(true), active: pan },
                ...(owner ? [{ label: "Adicionar token", Icon: Plus, click: () => open("library"), active: false }] : []),
                { label: "Camadas", Icon: Layers, click: () => open("layers"), active: false },
                { label: "Desfazer", Icon: Undo2, click: undo, active: false },
                { label: "Refazer", Icon: Redo2, click: redo, active: false },
            ].map(({ label, Icon, click, active }) => (
                <Button
                    key={label}
                    size="sm"
                    variant={active ? "default" : "ghost"}
                    title={label}
                    aria-label={label}
                    disabled={!click || disabled}
                    onClick={click}
                >
                    <Icon />
                </Button>
            ))}
        </div>
    )
}

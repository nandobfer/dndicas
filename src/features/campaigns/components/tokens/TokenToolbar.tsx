import { Hand, MousePointer2, Plus, Layers, Undo2, Redo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { ReactNode } from "react"
export type Panel = "library" | "layers" | "inspect"
export function TokenToolbar({
    owner,
    pan,
    tokenMode,
    mode,
    open,
    undo,
    redo,
    disabled,
    extra,
}: {
    owner: boolean
    pan: boolean
    /** Quando informado, diferencia Selecionar de outras ferramentas colaborativas ativas. */
    tokenMode?: "select" | "pan" | null
    mode: (v: boolean) => void
    open: (v: Panel) => void
    undo?: () => void
    redo?: () => void
    disabled: boolean
    extra?: ReactNode
}) {
    const activeToken = tokenMode === undefined ? (pan ? "pan" : "select") : tokenMode
    return (
        <div
            role="toolbar"
            aria-label="Tokens"
            className="absolute left-2 top-2 flex max-w-[calc(100%-6rem)] overflow-x-auto items-center gap-0.5 rounded-xl border border-white/15 bg-slate-950/80 p-1 text-white shadow-lg backdrop-blur-lg [&>button]:shrink-0"
        >
            {[
                {
                    label: "Selecionar",
                    Icon: MousePointer2,
                    click: () => mode(false),
                    active: activeToken === "select",
                },
                {
                    label: "Mover câmera",
                    Icon: Hand,
                    click: () => mode(true),
                    active: activeToken === "pan",
                },
            ].map(({ label, Icon, click, active }) => (
                <Button
                    key={label}
                    size="sm"
                    variant={active ? "default" : "ghost"}
                    title={extra ? `${label} (${label === "Selecionar" ? "V" : "H"})` : label}
                    aria-label={label}
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={click}
                >
                    <Icon />
                </Button>
            ))}
            {extra}
            {owner && (
                <Button
                    size="sm"
                    variant="ghost"
                    title="Adicionar token"
                    aria-label="Adicionar token"
                    disabled={disabled}
                    onClick={() => open("library")}
                >
                    <Plus />
                </Button>
            )}
            <Button size="sm" variant="ghost" title="Camadas" aria-label="Camadas" disabled={disabled} onClick={() => open("layers")}>
                <Layers />
            </Button>
            <Button size="sm" variant="ghost" title="Desfazer" aria-label="Desfazer" disabled={!undo || disabled} onClick={undo}>
                <Undo2 />
            </Button>
            <Button size="sm" variant="ghost" title="Refazer" aria-label="Refazer" disabled={!redo || disabled} onClick={redo}>
                <Redo2 />
            </Button>
        </div>
    )
}

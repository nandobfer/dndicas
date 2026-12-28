import { useRef } from "react"
import { CirclePlus, Ellipsis, SlidersHorizontal, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { Point } from "../../maps/geometry"
import type { TableTools } from "../../hooks/useTableTools"
import type { ToolMode } from "../../tools/shortcuts"
import { drawTitles } from "../../drawings/geometry"
import { measureTitles } from "../../tools/measurements"
import { toggleDock, useDock } from "../../table/dock"

const names: Record<ToolMode, string> = {
    select: "Selecionar",
    pan: "Mover",
    pointer: "Apontar",
    measure: "Medir",
    draw: "Desenhar",
    text: "Texto",
    note: "Anotação",
    edit: "Selecionar desenhos",
    focus: "Chamar atenção",
}
const withOptions: ToolMode[] = ["measure", "draw", "text", "note", "edit"]

type Props = {
    tools: TableTools
    walls: boolean
    /** Em tela pequena as opções da ferramenta são um painel do dock; nas demais já ficam à vista. */
    compact: boolean
    /** Preparação privada: as opções já ficam à vista na janela dela. */
    draft: boolean
    /** O encaixe só existe com a grade ligada. */
    grid: boolean
    selected: number
    disabled: boolean
    actions?: (point: Point) => void
}
/** Ferramenta ativa e os comandos que no desktop dependem de Shift, Ctrl, F, Backspace, Enter, Esc ou botão direito. Vale na mesa e na preparação. */
export function TableModeBar({ tools, walls, compact, draft: preparing, grid, selected, disabled, actions }: Props) {
    const { mode, modifiers, setModifiers, touchDraft: draft } = tools
    const menu = useRef<HTMLButtonElement>(null)
    const options = useDock().panel === "options"
    const detail = walls ? "" : mode === "measure" ? measureTitles[tools.options.mode] : mode === "draw" ? drawTitles[tools.drawKind] : ""
    const selecting = !walls && mode === "select",
        // Na preparação, `pan` é só a câmera: não há seleção nem arraste de token.
        hand = !walls && !preparing && mode === "pan"
    const toggle = (key: keyof typeof modifiers, label: string, hint: string) => (
        <Button
            size="sm"
            variant={modifiers[key] ? "default" : "outline"}
            aria-pressed={modifiers[key]}
            title={hint}
            onClick={() => setModifiers({ ...modifiers, [key]: !modifiers[key] })}
        >
            {label}
        </Button>
    )
    return (
        // A faixa cobre a base do mapa: só os botões recebem o toque, e a pinça passa entre eles.
        <div
            role="toolbar"
            aria-label="Modo da mesa"
            data-table-mode-bar
            className={`pointer-events-none absolute z-30 flex items-center gap-1 text-white ${compact ? "left-[var(--table-left,0px)] right-[var(--table-right,0px)] bottom-[var(--table-base,0px)] h-[var(--table-mode)] px-1.5" : "bottom-[calc(var(--table-bottom,0px)_+_0.5rem)] left-[var(--toolbar-space,4rem)] max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_14rem)]"}`}
        >
            <div className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto overscroll-contain rounded-xl [&>button]:shrink-0 border border-white/15 bg-slate-950/90 px-1.5 [scrollbar-width:none]">
                <span role="status" className="max-w-36 shrink-0 truncate px-1 text-xs font-semibold">
                    {walls ? "Paredes e portas" : compact && draft && detail ? detail : [preparing && mode === "pan" ? "Mover câmera" : names[mode], detail].filter(Boolean).join(" · ")}
                </span>
                {draft ? (
                    <>
                        <Button size="sm" variant="outline" aria-label="Remover último ponto" disabled={!draft.points} onClick={draft.undo}>
                            <Undo2 />
                        </Button>
                        <Button size="sm" disabled={!draft.ready} onClick={draft.finish}>
                            Concluir
                        </Button>
                        <Button size="sm" variant="ghost" aria-label="Cancelar traçado" onClick={draft.cancel}>
                            <X />
                        </Button>
                        {draft.add && draft.floating && (
                            // Usado com o outro dedo ainda no mapa: nesse caso o navegador não gera clique.
                            <Button size="sm" variant="outline" onPointerDown={draft.add} onClick={(e) => e.detail === 0 && draft.add?.()}>
                                <CirclePlus />
                                Adicionar ponto
                            </Button>
                        )}
                    </>
                ) : (
                    <>
                        {compact && !preparing && (walls || withOptions.includes(mode)) && (
                            <Button size="sm" variant={options ? "default" : "outline"} aria-expanded={options} onClick={() => toggleDock("options")}>
                                <SlidersHorizontal />
                                {!walls && mode === "edit" ? "Lista" : "Opções"}
                            </Button>
                        )}
                        {selecting && toggle("multiple", "Múltipla", "Somar itens à seleção e abrir a caixa de seleção")}
                        {(selecting || hand) && actions && (
                            <Button
                                ref={menu}
                                size="sm"
                                variant="outline"
                                aria-haspopup="menu"
                                disabled={disabled}
                                onClick={() => {
                                    const box = menu.current!.getBoundingClientRect()
                                    actions({ x: box.left, y: box.top })
                                }}
                            >
                                <Ellipsis />
                                Ações{selected > 0 && ` · ${selected}`}
                            </Button>
                        )}
                    </>
                )}
                {grid && (walls || hand || mode === "select" || mode === "measure" || mode === "draw") && toggle("free", "Livre", "Suspender o encaixe na grade")}
            </div>
        </div>
    )
}

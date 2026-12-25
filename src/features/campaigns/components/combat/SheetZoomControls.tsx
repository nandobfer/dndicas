import { useSyncExternalStore } from "react"
import { Minus, MoveHorizontal, Plus } from "lucide-react"
import { cn } from "@/core/utils"
import { SHEET_ZOOM_MAX, SHEET_ZOOM_MIN, type SheetScale } from "../../table/sheet-scale"

const BUTTON =
    "grid place-items-center rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:text-white aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"

/** Zoom da ficha, no cabeçalho da janela. Só ele é renderizado quando a escala muda. */
export function SheetZoomControls({ scale }: { scale: SheetScale }) {
    const zoom = useSyncExternalStore(scale.subscribe, scale.current, scale.current)
    const percent = `${Math.round(zoom.scale * 100)}%`
    // `aria-disabled` em vez de `disabled`: no limite, o botão não perde o foco do teclado.
    const least = zoom.scale <= SHEET_ZOOM_MIN,
        most = zoom.scale >= SHEET_ZOOM_MAX
    return (
        // Sem a ação padrão do mouse, o campo em edição continua com o foco.
        <div role="group" aria-label="Zoom da ficha" className="flex items-center gap-1" onMouseDown={(event) => event.preventDefault()}>
            {/* Na largura mínima de um celular não cabem todos: lá, a pinça faz o mesmo. */}
            <button type="button" data-window-action aria-label="Diminuir zoom da ficha" title="Diminuir zoom" aria-disabled={least} className={cn(BUTTON, "max-[359px]:hidden")} onClick={() => !least && scale.step(-1)}>
                <Minus className="size-3.5" aria-hidden />
            </button>
            <span data-sheet-percent className="min-w-8 text-center text-[10px] font-bold tabular-nums text-white/60">
                {percent}
            </span>
            <button type="button" data-window-action aria-label="Aumentar zoom da ficha" title="Aumentar zoom" aria-disabled={most} className={cn(BUTTON, "max-[359px]:hidden")} onClick={() => !most && scale.step(1)}>
                <Plus className="size-3.5" aria-hidden />
            </button>
            <button
                type="button"
                data-window-action
                aria-label="Ajustar à janela"
                title="Ajustar à janela"
                aria-pressed={!zoom.manual}
                className={cn(BUTTON, !zoom.manual && "text-primary")}
                onClick={() => scale.follow()}
            >
                <MoveHorizontal className="size-3.5" aria-hidden />
            </button>
            {/* Em automático o texto não muda: redimensionar a janela não vira uma sequência de avisos. */}
            <span role="status" className="sr-only">
                {zoom.manual ? `Zoom da ficha em ${percent}` : "Ficha ajustada à janela"}
            </span>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-white/10" />
        </div>
    )
}

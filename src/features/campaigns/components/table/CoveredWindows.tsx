import { Compass, Shield, Volume2 } from "lucide-react"
import { bringForward, useCovered, type WindowGroup } from "./window-layer"

const icons = { preparation: Compass, sound: Volume2, shield: Shield }

/**
 * Na barra de título da janela da frente, traz a aberta que está há mais tempo sem aparecer. Encaixada ou maximizada, a janela cobre até o cabeçalho
 * da mesa, e este é o caminho para as outras. Um botão só, porque a barra é estreita no celular: repetir passa por todas.
 */
export function CoveredWindows({ id, group = "preparation" }: { id: string; group?: WindowGroup }) {
    // O som já oferece a volta à preparação no rodapé dele.
    const next = useCovered(id).others.find((other) => group !== "sound" || other.group !== "preparation")
    if (!next) return null
    const Icon = icons[next.group],
        label = `Mostrar · ${next.title}`
    return (
        <button
            type="button"
            data-window-action
            aria-label={label}
            title={label}
            onClick={() => bringForward(next)}
            className="grid place-items-center rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:text-white"
        >
            <Icon className="size-3.5" aria-hidden />
        </button>
    )
}

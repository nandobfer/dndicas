import { AppWindow, PanelTopClose } from "lucide-react"
import { toast } from "sonner"
import { attach, detach } from "./coordinator"
import type { Detachable } from "./useDetachable"

/** Leva a janela para outro monitor e a traz de volta. */
export function DetachButton({ window: { slot, detached, busy }, title }: { window: Detachable; title: string }) {
    const label = detached ? "Reintegrar à mesa" : "Destacar janela"
    const Icon = detached ? PanelTopClose : AppWindow
    const run = async () => {
        if (detached) return attach(slot)
        if (!(await detach(slot))) toast.error("Não foi possível destacar a janela", { description: "Ela continua na mesa, com tudo o que você tinha aberto. Tente de novo." })
    }
    return (
        <button
            type="button"
            data-window-action
            aria-label={`${label}: ${title}`}
            title={label}
            aria-disabled={busy}
            onClick={(event) => {
                event.stopPropagation()
                if (!busy) void run()
            }}
            className="grid place-items-center rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-wait aria-disabled:opacity-40"
        >
            <Icon className="size-3.5" aria-hidden />
        </button>
    )
}

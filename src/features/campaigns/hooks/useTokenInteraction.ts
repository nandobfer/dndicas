import { useLayoutEffect, useRef } from "react"
import { toast } from "sonner"
import type { Control } from "../components/maps/MapViewport"
import { tokenTool, type Actions } from "../tokens/interaction"
import { imagePool } from "../tokens/animation"
import { drawSelection, drawToken, inView } from "../tokens/renderer"
import { projected } from "../tokens/reconciliation"
import type { Preview } from "../server/token-realtime"
export function useTokenInteraction(control: Control | null, actions: Actions, frames: Preview[]) {
    const latest = useRef({ actions, frames }),
        active = useRef<ReturnType<typeof tokenTool> | null>(null)
    useLayoutEffect(() => {
        latest.current = { actions, frames }
        if (actions.blocked || active.current?.stale()) control?.cancel()
        if (!actions.placing && active.current?.state.local[0]?.id === "preview") active.current.reset()
        control?.invalidate()
    })
    useLayoutEffect(() => {
        if (!control) return
        const tool = tokenTool(
                () => latest.current.actions,
                control.invalidate,
                () => control.camera().zoom,
            ),
            pool = imagePool(control.invalidate, () => toast.warning("Imagem indisponível. Reabra a cena para tentar novamente."))
        active.current = tool
        const { state } = tool
        const items = () => [
            ...projected(latest.current.actions.items, latest.current.frames).map((t) => state.local.find((i) => i.id === t.id) ?? t),
            ...state.local.filter((t) => t.id === "preview"),
        ]
        const remove = control.registerTool(tool.tool)
        const layers = (["objects", "tokens"] as const).map((slot) =>
            control.register(slot, (ctx, f) => {
                const visible = items().filter((t) => inView(t, f))
                if (slot === "objects") pool.retain(new Set(visible.flatMap((t) => (t.image ? [t.image] : []))))
                for (const t of visible)
                    if ((slot === "objects") === (t.layer === "decoration" || t.layer === "objects")) drawToken(ctx, t, f, pool)
            }),
        )
        const selection = control.register("selection", (ctx, f) => {
            const { selected, owner } = latest.current.actions
            for (const t of items())
                if (selected.some((s) => s.id === t.id)) drawSelection(ctx, t, f, owner && selected.length === 1 && !t.locked)
            if (state.box) {
                const [a, b] = state.box
                ctx.fillStyle = "#0ea5e933"
                ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
                ctx.strokeStyle = "#38bdf8"
                ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
            }
        })
        return () => {
            active.current = null
            remove()
            selection()
            layers.forEach((off) => off())
            pool.destroy()
        }
    }, [control])
}

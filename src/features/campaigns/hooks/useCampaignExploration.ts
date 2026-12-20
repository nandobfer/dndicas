import { useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { memoryLayer } from "../exploration/renderer"
import { gesture } from "../exploration/interaction"
import type { FogShape, Manifest } from "../exploration/schema"
import type { Control } from "../components/maps/MapViewport"
import type { TableSession } from "../table/realtime/session"
import type { Board } from "../tokens/schema"
import type { Preview } from "../scenes/schema"

export type FogProps = { room: TableSession; control: Control; map: Preview & { name?: string }; board: Board }
export function useCampaignExploration(
    { room, control, map, board }: FogProps,
    active: boolean,
    target: string,
    kind: FogShape["kind"],
    radius: number,
    hide: boolean,
) {
    const [pending, setPending] = useState(false),
        complete = useRef<() => void>(() => {})
    const revision = board.vision?.fogRevision ?? board.sequence,
        stamp = board.barriers?.stamp
    async function send(recipient: string, shape?: FogShape) {
        if (pending || revision === undefined || stamp === undefined) return
        setPending(true)
        try {
            await room.command(
                "exploration",
                { action: shape ? (hide ? "hide" : "reveal") : "reset", shape, target: recipient, revision, stamp },
                crypto.randomUUID(),
            )
        } catch {
            toast.error("Não foi possível atualizar a névoa. Confira a mesa e tente novamente.")
        } finally {
            setPending(false)
        }
    }
    useLayoutEffect(() => {
        if (!active || pending || room.switching || !room.ready) return
        const edit = gesture(kind, radius, map, control.invalidate, (s) => void send(target, s))
        complete.current = edit.complete
        const abort = new AbortController(),
            layer = memoryLayer(room, control.invalidate)
        const as = target === "shared" ? room.campaign.members.find((m) => m.role === "player")?.id : target
        if (as && as !== "players")
            void api
                .get(`${room.base}/exploration`, { signal: abort.signal, params: { version: room.version, as } })
                .then(({ data }) => {
                    if (!abort.signal.aborted) {
                        layer.update(data.data as Manifest, as)
                        control.invalidate()
                    }
                })
                .catch(() => {
                    if (!abort.signal.aborted) toast.error("Não foi possível carregar as lembranças.")
                })
        const off = control.addTool(edit.tool),
            remove = control.register("self", (ctx, frame) => {
                if (as && as !== "players") {
                    ctx.fillStyle = "#03061566"
                    ctx.fillRect(0, 0, map.width, map.height)
                    ctx.globalCompositeOperation = "screen"
                    layer.draw(ctx, frame)
                    ctx.globalCompositeOperation = "source-over"
                }
                edit.draw(ctx, hide)
            })
        return () => {
            abort.abort()
            layer.reset()
            off()
            remove()
            complete.current = () => {}
        }
    }, [room, room.ready, room.switching, control, map, active, target, kind, radius, hide, pending, revision, stamp])
    return { pending, finish: () => complete.current(), reset: (recipient: string) => send(recipient) }
}

import { useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { memoryLayer } from "../exploration/renderer"
import type { FogScene } from "../engine/fog"
import { mark, stage } from "../engine/frame-profiler"
import { gesture } from "../exploration/interaction"
import type { Draft } from "../table/touch"
import type { FogShape, Manifest } from "../exploration/schema"
import type { Control } from "../components/maps/MapViewport"
import type { TableSession } from "../table/realtime/session"
import type { Board } from "../tokens/schema"
import type { Preview } from "../scenes/schema"

export type FogProps = {
    room: TableSession
    control: Control
    map: Preview & { name?: string }
    board: Board
    onDraft?: (draft: Draft | undefined) => void
    /** Motor das lembranças da prévia. Sem ele, vale o TypeScript direto. */
    fog?: { open: () => FogScene }
}
export function useCampaignExploration(
    { room, control, map, board, onDraft, fog }: FogProps,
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
    const { width, height } = map
    const id = room.sceneId
    const editing = active && !pending && !room.switching && room.ready && !room.observing && !!board.vision?.ambient?.manualFog
    const layer = useRef<ReturnType<typeof memoryLayer> | null>(null)
    const as = target === "shared" ? room.campaign.members.find((m) => m.role === "player")?.id : target
    async function send(recipient: string, shape?: FogShape) {
        if (pending || !room.ready || room.switching || room.observing || revision === undefined || stamp === undefined) return
        setPending(true)
        try {
            await room.command(
                "exploration",
                {
                    action: shape ? (hide ? "hide" : "reveal") : "reset",
                    shape,
                    target: recipient,
                    revision,
                    stamp,
                },
                crypto.randomUUID(),
            )
        } catch {
            toast.error("Não foi possível atualizar a névoa. Confira a mesa e tente novamente.")
        } finally {
            setPending(false)
        }
    }
    const latestSend = useRef(send)
    useLayoutEffect(() => {
        latestSend.current = send
    })
    useLayoutEffect(() => {
        if (!editing || !as || as === "players") return
        const abort = new AbortController(),
            preview = memoryLayer(room, () => control.invalidate("described"), { width, height }, control.still, control.track, fog?.open())
        layer.current = preview
        void api
            .get(`${room.base}/exploration`, {
                signal: abort.signal,
                params: { version: room.version, as },
                headers: { "X-Scene": room.sceneId },
            })
            .then(({ data }) => {
                if (!abort.signal.aborted) {
                    preview.update(data.data as Manifest, as)
                    control.invalidate()
                }
            })
            .catch(() => {
                if (!abort.signal.aborted) toast.error("Não foi possível carregar as lembranças.")
            })
        return () => {
            abort.abort()
            preview.destroy()
            layer.current = null
        }
    }, [editing, room, control, as, id, revision, stamp, width, height, fog])
    useLayoutEffect(() => {
        if (!editing) return
        // O primeiro ponto fixa a revisão para que um reinício durante o gesto continue invalidando a edição.
        const edit = gesture(
            kind,
            radius,
            { width, height },
            () => {
                mark("exploration")
                control.invalidate("described")
            },
            () => {
                const sendAtStart = latestSend.current
                return (shape) => void sendAtStart(target, shape)
            },
            onDraft,
        )
        complete.current = edit.complete
        const off = control.addTool(edit.tool),
            remove = control.register("self", (ctx, frame) => {
                stage("fog", () => {
                    if (as && as !== "players") {
                        ctx.fillStyle = "#03061566"
                        ctx.fillRect(0, 0, map.width, map.height)
                        ctx.globalCompositeOperation = "screen"
                        layer.current?.draw(ctx, frame)
                        ctx.globalCompositeOperation = "source-over"
                    }
                    edit.draw(ctx, hide)
                })
            })
        return () => {
            edit.tool.cancel()
            off()
            remove()
            complete.current = () => {}
        }
    }, [
        editing,
        room,
        room.presentation,
        control,
        id,
        width,
        height,
        board.version,
        board.vision?.shared,
        as,
        target,
        kind,
        radius,
        hide,
        stamp,
        onDraft,
    ])
    return {
        pending,
        finish: () => complete.current(),
        reset: (recipient: string) => send(recipient),
    }
}

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { useRoom } from "../table/realtime/session"
import { request, type ActorView, type Command, type Snapshot, type RequestData } from "../combat/schema"

export function useCampaignCombat() {
    const room = useRoom(),
        ready = room?.ready,
        admission = room?.admission
    const [snapshot, set] = useState<Snapshot>(),
        [suspended, suspend] = useState(false),
        [pending, wait] = useState<RequestData>()
    const current = useRef<RequestData | undefined>(undefined)
    const resolver = useRef<((revision?: number) => void) | undefined>(undefined)
    useEffect(() => () => resolver.current?.(), [])
    const finish = (revision?: number) => {
        current.current = undefined
        wait(undefined)
        resolver.current?.(revision)
        resolver.current = undefined
        if (!revision) toast.error("A alteração foi recusada. Confira os dados atualizados.")
    }
    async function send(cmd: Command, revision = snapshot?.revision) {
        if (!room?.ready || room.observing || room.switching || current.current || revision == null) {
            toast.warning("Alteração não enviada. Aguarde a conexão e a confirmação da operação anterior.")
            return undefined
        }
        const parsed = request.safeParse({ cmd, operation: randomId(), revision })
        if (!parsed.success) {
            toast.error("Confira os valores antes de salvar.")
            return undefined
        }
        current.current = parsed.data
        wait(parsed.data)
        return new Promise<number | undefined>((resolve) => {
            resolver.current = resolve
            room.send({ type: "combat", ...parsed.data })
        })
    }
    useLayoutEffect(() => {
        if (!room) {
            set(undefined)
            return
        }
        if (!ready) suspend(true)
        let parts: ActorView[] = []
        const abort = new AbortController()
        function accept(view: Snapshot) {
            suspend(false)
            set((prev) => (prev && prev.sequence > view.sequence ? prev : view))
        }
        if (ready) room.combat = (e) => {
            if (e.type === "combat-part") parts.push(...e.actors)
            else if (e.type === "combat-state") {
                accept({ ...e.snapshot, actors: [...parts, ...e.snapshot.actors] })
                parts = []
            } else if (current.current?.operation === e.operation) finish(e.type === "combat-ack" ? e.revision : undefined)
        }
        if (ready) room.send({ type: "combat-watch" })
        const url = `${room.base}/combat`
        let timer: ReturnType<typeof setTimeout> | undefined
        async function reconcile() {
            try {
                const r = await api.get(url, { signal: abort.signal, headers: { "X-Scene": room?.sceneId } })
                if (!abort.signal.aborted && r.data.data?.actors) accept(r.data.data)
            } catch (error) {
                if (abort.signal.aborted) return
                const status = (error as { response?: { status?: number } }).response?.status
                if (status && [401, 403, 404].includes(status)) set(undefined)
                if (!ready) suspend(true)
            }
            if (!ready && !abort.signal.aborted) timer = setTimeout(reconcile, 15000)
        }
        if (!room.observing) void reconcile()
        return () => {
            clearTimeout(timer)
            abort.abort()
            room.combat = undefined
        }
    }, [room, ready, admission, room?.observing])
    useLayoutEffect(() => {
        if (!room) return
        room.indicators = new Map(suspended ? [] : snapshot?.actors.flatMap((a) => a.tokens.map((id) => [id, a] as const)))
        room.paint?.()
    }, [room, snapshot, suspended])
    useEffect(() => {
        if (!room || !ready || !pending) return
        const abort = new AbortController()
        async function recover() {
            if (!room?.ready || !pending || abort.signal.aborted) return
            try {
                const { data } = await api.get(`${room.base}/combat/operations/${pending.operation}`, { signal: abort.signal })
                if (abort.signal.aborted || current.current !== pending) return
                if (data.data.revision != null) {
                    finish(data.data.revision)
                    room.send({ type: "combat-watch" })
                    return
                }
                if (room.observing) return finish()
                room.send({ type: "combat", ...pending })
            } catch {
                if (!abort.signal.aborted) toast.warning("Aguardando confirmação da mesa…")
            }
            if (!abort.signal.aborted) timer = setTimeout(recover, 9000)
        }
        let timer = setTimeout(recover, 5000)
        return () => {
            clearTimeout(timer)
            abort.abort()
        }
    }, [pending, ready, room, admission])
    return { snapshot, suspended: suspended || !!room?.observing || !!room?.switching, send, busy: !ready || !!pending }
}

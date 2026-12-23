import { useEffect, useRef, useState } from "react"
import { api } from "@/lib/api"
import { acquireChannel, releaseChannel, isPusherClientAvailable } from "@/lib/pusher/client"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGN_EVENTS as events } from "../constants"
import type { Campaign } from "../types"
import type { Command, Transform } from "../tokens/schema"
import { GESTURE_TTL } from "../table/gestures"
import type { Preview } from "../server/token-realtime"
import { useRoom } from "../table/realtime/session"
type DragSession = { id: string; firstSequence: number }
export function useTokenRealtime(c: Campaign, sceneId: string, version: number, draft: boolean, refresh: () => void) {
    const [frames, set] = useState<Preview[]>([]),
        [offline, fail] = useState(false),
        last = useRef(-Infinity),
        counter = useRef(0),
        resend = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
        latest = useRef<Command | null>(null),
        drag = useRef<Promise<DragSession | null> | null>(null)
    const user = c.me.userId,
        id = c.id,
        member = c.me.id
    const room = useRoom()
    const available = !room && isPusherClientAvailable()
    useEffect(() => {
        if (!available) return
        const name = campaignsUserChannel(user),
            channel = acquireChannel(name),
            timers = new Map<string, ReturnType<typeof setTimeout>>()
        const seen = new Map<string, number>()
        const requests = new AbortController()
        let generation = 0
        const clear = (key: string) => {
            clearTimeout(timers.get(key))
            timers.delete(key)
            set((old) => old.filter((f) => f.memberId !== key))
        }
        const update = (e: { campaignId: string }) => {
            if (e.campaignId === id) {
                generation++
                set([])
                refresh()
            }
        }
        const preview = async (signal: Omit<Preview, "items">) => {
            if (
                draft ||
                signal.campaignId !== id ||
                signal.sceneId !== sceneId ||
                signal.version !== version ||
                signal.memberId === member ||
                signal.sequence <= (seen.get(signal.memberId) ?? 0)
            )
                return
            const epoch = generation
            const requested = performance.now()
            const response = await api
                .get<{ data: (Preview & { deliveredAt: number }) | null }>(
                    `/campaigns/${id}/table/tokens/gestures/${encodeURIComponent(signal.memberId)}`,
                    {
                        signal: requests.signal,
                    },
                )
                .catch(() => undefined)
            if (requests.signal.aborted || epoch !== generation) return
            if (!response) {
                fail(true)
                refresh()
                return
            }
            const e = response.data.data
            if (!e) return
            const now = performance.now()
            const age = Math.max(now - requested, e.deliveredAt - e.at)
            if (
                e.memberId !== signal.memberId ||
                e.campaignId !== id ||
                e.memberId === member ||
                e.sceneId !== sceneId ||
                e.version !== version ||
                !Number.isSafeInteger(e.sequence) ||
                e.sequence <= (seen.get(e.memberId) ?? 0) ||
                !Number.isFinite(age) ||
                age >= GESTURE_TTL
            )
                return
            // O servidor já limita a frequência. GETs sobrepostos podem terminar em qualquer ordem.
            seen.set(e.memberId, e.sequence)
            clear(e.memberId)
            set((old) => [e, ...old])
            timers.set(
                e.memberId,
                setTimeout(() => clear(e.memberId), GESTURE_TTL - age),
            )
        }
        const cancel = (e: Preview) => {
            if (e.campaignId === id && e.sceneId === sceneId && e.version === version) {
                seen.set(e.memberId, Math.max(seen.get(e.memberId) ?? 0, e.sequence))
                set((old) => old.filter((f) => f.memberId !== e.memberId || f.sequence > e.sequence))
            }
        }
        channel.bind(events.tokens, update)
        channel.bind(events.preview, preview)
        channel.bind(events.cancelled, cancel)
        return () => {
            clearTimeout(resend.current)
            resend.current = undefined
            drag.current = null
            latest.current = null
            requests.abort()
            timers.forEach(clearTimeout)
            channel.unbind(events.tokens, update)
            channel.unbind(events.preview, preview)
            channel.unbind(events.cancelled, cancel)
            releaseChannel(name)
        }
    }, [user, id, member, sceneId, version, draft, refresh, available])
    function send(cmd: Command | Transform, cancel = false, retry?: "limited" | "expired") {
        if (draft) return
        if (room) {
            if (cancel) room.end()
            else if (cmd.action === "move" || cmd.action === "transform") room.update(cmd)
            return
        }
        const now = performance.now()
        if (cancel) {
            clearTimeout(resend.current)
            resend.current = undefined
            latest.current = null
        }
        if (draft || !isPusherClientAvailable() || cmd.action !== "move") {
            if (cancel) drag.current = null
            return
        }
        if (!cancel) latest.current = cmd
        if (!cancel && (resend.current !== undefined || (!retry && now - last.current < 50))) return
        const url = `/campaigns/${id}/table/tokens/gestures`
        const sequence = ++counter.current
        const headers = { "If-Match": version, "X-Sequence": sequence, "X-Access-Version": c.accessVersion, "X-Scene": sceneId }
        if (!cancel && (!drag.current || now - last.current >= GESTURE_TTL)) {
            const opening: Promise<DragSession | null> = api
                .post<{ data: { ticket: string | null } }>(url, cmd, { headers: { ...headers, "X-Gesture": "reserve" } })
                .then(async ({ data }) => {
                    if (drag.current !== opening || !data.data.ticket || !latest.current) return null
                    const firstSequence = counter.current
                    const response = await api.post<{ data: { drag: string | null; accepted: boolean } }>(url, latest.current, {
                        headers: { ...headers, "X-Sequence": firstSequence, "X-Gesture": "start", "X-Reservation": data.data.ticket },
                    })
                    const { drag: id, accepted } = response.data.data
                    if (id && !accepted && drag.current === opening) {
                        // Agrupa movimentos durante o intervalo, inclusive quando o ponteiro já parou.
                        resend.current = setTimeout(() => {
                            resend.current = undefined
                            // Uma sessão reaberta conserva o limite de uma recuperação mesmo se o primeiro quadro for limitado.
                            if (drag.current === opening && latest.current) send(latest.current, false, retry ?? "limited")
                        }, 50)
                    }
                    return id ? { id, firstSequence } : null
                })
            drag.current = opening
        }
        const session = drag.current
        if (!session) return
        last.current = now
        if (cancel) drag.current = null
        void session
            .then(async (gesture) => {
                if (!gesture) {
                    if (session === drag.current) {
                        drag.current = null
                        fail(true)
                    }
                    return
                }
                if (!cancel && (session !== drag.current || counter.current !== sequence || resend.current !== undefined)) return
                if (!cancel && sequence === gesture.firstSequence) {
                    fail(false)
                    return
                }
                const response = await api.post<{ data: { rejected?: string } }>(url, cmd, {
                    headers: { ...headers, "X-Gesture": gesture.id, "X-Cancel": cancel ? "1" : "0" },
                })
                if (cancel || session !== drag.current || !latest.current) return
                if (response.data.data.rejected === "expired") {
                    drag.current = null
                    if (retry !== "expired") send(latest.current, false, "expired")
                    else fail(true)
                    return
                }
                if (!response.data.data.rejected) fail(false)
            })
            .catch(() => {
                if (!cancel && drag.current === session) {
                    drag.current = null
                    fail(true)
                    refresh()
                }
            })
    }
    return { frames, offline: room ? !room.ready : offline || !available, send }
}

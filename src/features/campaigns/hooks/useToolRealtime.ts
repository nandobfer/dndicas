import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { api } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { acquireChannel, releaseChannel, getPusherClient, isPusherClientAvailable } from "@/lib/pusher/client"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGN_EVENTS as events } from "../constants"
import { GESTURE_TTL } from "../table/gestures"
import type { Point } from "../maps/geometry"
import type { Control } from "../components/maps/MapViewport"
import type { Campaign } from "../types"
import type { Signal, Visual } from "../tools/schema"
import { useRoom } from "../table/realtime/session"

type FocusFrame = Signal & { point: Point; at: number; deliveredAt: number }
type GestureFrame = Signal & {
    visual: Visual
    at: number
    deliveredAt: number
}
export type IncomingVisual = {
    id: string
    session?: string
    memberId: string
    visual: Visual
    at: number
    expires: number
    sequence: number
    /** Nome de autoria resolvido pela sala (personagem, token ou `mestre`). */
    name?: string
}
export type LocalVisual = { visual: Visual; at: number; expires: number }
const CANCEL = Symbol("cancel")
const NONE = Symbol("none")
type Desired = Visual | typeof CANCEL | typeof NONE
type ServerGesture = {
    generation: number
    desired: Desired
    latest: Visual
    session?: string
    requestId?: string
    requestedAt?: number
    previous?: string
    seq: number
    lastAt: number
    pumping: boolean
    done: boolean
    closingFinal: boolean
    disposed: boolean
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const readDesired = (g: ServerGesture): Desired => g.desired

export function useToolRealtime({
    campaign,
    sceneId,
    publication,
    draft,
    paused,
    control,
    onDrawingsChanged,
    drawingRevision = 0,
}: {
    campaign: Campaign
    sceneId: string
    publication: number
    draft: boolean
    paused: boolean
    control: Control | null
    onDrawingsChanged?: () => void
    drawingRevision?: number
}) {
    const user = campaign.me.userId,
        member = campaign.me.id,
        id = campaign.id,
        accessVersion = campaign.accessVersion,
        base = `/campaigns/${id}/table/tools`,
        headers = {
            "If-Match": String(publication),
            "X-Access-Version": String(accessVersion),
            "X-Scene": sceneId,
        }
    const room = useRoom()
    const available = !room && isPusherClientAvailable()
    const [frames, setFrames] = useState<IncomingVisual[]>([])
    const [local, setLocal] = useState<LocalVisual | null>(null)
    const [localFocus, setLocalFocus] = useState<LocalVisual | null>(null)
    const [offline, setOffline] = useState(false)
    const config = useRef({
        id,
        member,
        sceneId,
        publication,
        accessVersion,
        base,
        headers,
        control,
        draft,
        paused,
        onDrawingsChanged,
    })
    config.current = {
        id,
        member,
        sceneId,
        publication,
        accessVersion,
        base,
        headers,
        control,
        draft,
        paused,
        onDrawingsChanged,
    }
    const controlRef = useRef<Control | null>(control)
    controlRef.current = control
    const pendingFocus = useRef<{ at: Point; expires: number } | null>(null)
    const active = useRef<ServerGesture | null>(null)
    const generation = useRef(0)
    const tab = useRef<string | null>(null)
    const reservation = useRef(Promise.resolve())
    const mounted = useRef(true)
    const localTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])
    useEffect(() => {
        if (!control || !pendingFocus.current) return
        const f = pendingFocus.current
        if (f.expires <= Date.now()) {
            pendingFocus.current = null
            return
        }
        pendingFocus.current = null
        control.centerOn(f.at, f.expires)
    }, [control])

    const pump = useCallback(async (g: ServerGesture) => {
        if (g.pumping || g.done) return
        g.pumping = true
        const recover = () => {
            if (active.current !== g || g.generation !== generation.current || g.disposed || g.done || !mounted.current) {
                g.done = true
                return
            }
            // Apenas uma sessão confirmada inicia outro pedido de reserva.
            if (g.session) {
                g.previous = g.session
                g.session = undefined
                g.requestId = undefined
            }
            g.desired = g.latest
            g.lastAt = performance.now()
        }
        try {
            while (!g.done && g.desired !== NONE && (g.generation === generation.current || (g.desired === CANCEL && g.session))) {
                const now = performance.now()
                if (!g.lastAt || now - g.lastAt >= 50 || g.desired === CANCEL) {
                    let wanted: Desired = g.desired
                    g.desired = NONE
                    const cfg = config.current
                    if (!g.session) {
                        if (wanted === CANCEL) break
                        const retry = !!g.requestId
                        // Não repetir depois que o servidor já pode ter descartado a ordem das reservas.
                        if (retry && g.requestedAt !== undefined && now - g.requestedAt >= 30_000) {
                            g.done = true
                            break
                        }
                        if (!retry) g.requestedAt = now
                        tab.current ??= randomId()
                        const order = { tab: tab.current, generation: g.generation }
                        g.requestId ??= randomId()
                        // Uma reserva antiga não pode substituir uma sessão iniciada depois dela.
                        const request = reservation.current.then(() =>
                            g.generation === generation.current && !g.done && readDesired(g) !== CANCEL
                                ? api.post<{ data: { session?: string; rejected?: string } }>(
                                      `${cfg.base}/gestures`,
                                      { session: "reserve", requestId: g.requestId, previous: g.previous, retry, order },
                                      { headers: cfg.headers },
                                  )
                                : undefined,
                        )
                        reservation.current = request.then(
                            () => undefined,
                            () => undefined,
                        )
                        const response = await request
                        if (!response) break
                        if (g.done || g.disposed || g.generation !== generation.current) break
                        if (response.data.data.rejected === "superseded") {
                            g.done = true
                            break
                        }
                        if (!response.data.data.session) {
                            if (mounted.current) setOffline(true)
                            break
                        }
                        g.session = response.data.data.session
                        g.seq = 0
                        const latest: Desired = readDesired(g)
                        if (latest !== NONE) {
                            wanted = latest
                            g.desired = NONE
                        }
                    }
                    if (g.done || g.disposed) break
                    g.lastAt = performance.now()
                    const sequence = ++g.seq,
                        body = wanted === CANCEL ? { session: g.session, sequence } : { session: g.session, sequence, visual: wanted }
                    const response = await api.post<{
                        data: { synced: boolean; rejected?: string }
                    }>(`${cfg.base}/gestures`, body, { headers: cfg.headers })
                    if (g.done) break
                    const data = response.data.data
                    if (data.rejected === "superseded") {
                        g.done = true
                        break
                    }
                    if (data.rejected === "expired") {
                        recover()
                        continue
                    }
                    if (data.rejected === "limited") {
                        g.lastAt = 0
                        if (wanted !== CANCEL) g.desired = g.desired === NONE ? wanted : g.desired
                        await sleep(48)
                        continue
                    }
                    if (mounted.current) setOffline(!data.synced && wanted !== CANCEL)
                    if (wanted === CANCEL || g.closingFinal) {
                        if (g.desired === NONE) {
                            g.done = true
                            if (active.current === g) active.current = null
                            break
                        }
                    }
                    continue
                }
                await sleep(Math.max(1, 50 - (performance.now() - g.lastAt)))
            }
        } catch (error) {
            if (mounted.current && !g.disposed) setOffline(true)
            const status = (error as { response?: { status?: number } } | null)?.response?.status
            if (status && status < 500 && status !== 408 && status !== 429) g.done = true
            else {
                await sleep(500)
                recover()
            }
        } finally {
            g.pumping = false
            if (!g.done && !g.disposed && g.generation === generation.current && g.desired !== NONE) void pump(g)
        }
    }, [])

    const begin = useCallback(
        (visual: Visual) => {
            const old = active.current
            if (old && !old.done) {
                old.desired = CANCEL
                old.closingFinal = false
                void pump(old)
            }
            const g: ServerGesture = {
                generation: ++generation.current,
                desired: visual,
                latest: visual,
                seq: 0,
                lastAt: 0,
                pumping: false,
                done: false,
                closingFinal: false,
                disposed: false,
            }
            active.current = g
            clearTimeout(localTimer.current)
            setLocalFocus(null)
            setLocal({ visual, at: Date.now(), expires: Date.now() + GESTURE_TTL })
            void pump(g)
        },
        [pump],
    )
    const update = useCallback(
        (visual: Visual) => {
            const g = active.current
            setLocal({ visual, at: Date.now(), expires: Date.now() + GESTURE_TTL })
            if (!g || g.done || g.closingFinal) return
            g.desired = visual
            g.latest = visual
            void pump(g)
        },
        [pump],
    )
    const end = useCallback(
        (final?: Visual) => {
            const g = active.current
            if (!g || g.done) {
                setLocal(null)
                active.current = null
                return
            }
            active.current = null
            if (final) {
                clearTimeout(localTimer.current)
                setLocal({
                    visual: final,
                    at: Date.now(),
                    expires: Date.now() + GESTURE_TTL,
                })
                localTimer.current = setTimeout(() => {
                    if (mounted.current) setLocal((old) => (old?.visual === final ? null : old))
                }, GESTURE_TTL)
                g.desired = final
                g.closingFinal = true
                void pump(g)
            } else {
                g.desired = CANCEL
                g.closingFinal = false
                setLocal(null)
                void pump(g)
            }
        },
        [pump],
    )
    const cancelActive = useCallback(() => {
        const g = active.current
        active.current = null
        setLocal(null)
        if (!g || g.done) return
        if (!g.session) {
            g.done = true
            return
        }
        g.done = true
        g.disposed = true
        g.desired = CANCEL
        g.closingFinal = false
        const cfg = config.current,
            sequence = ++g.seq
        void api.post(`${cfg.base}/gestures`, { session: g.session, sequence }, { headers: cfg.headers }).catch(() => undefined)
    }, [])

    useEffect(() => {
        if (draft || paused || !available) return
        const heartbeat = setInterval(() => {
            const g = active.current
            if (g && !g.done && !g.pumping && local && performance.now() - g.lastAt >= 450) {
                g.desired = local.visual
                void pump(g)
            }
        }, 500)
        return () => clearInterval(heartbeat)
    }, [draft, paused, available, local, pump])

    useEffect(() => {
        if (draft || paused || !available) return
        const connection = getPusherClient().connection,
            channel = acquireChannel(campaignsUserChannel(user)),
            seen = new Map<string, number>(),
            focusSeen = new Set<string>(),
            requestTimers = new Map<string, ReturnType<typeof setTimeout>>()
        let newestFocus = 0,
            disconnected = false,
            disposed = false,
            epoch = 0
        const clearTimer = (key: string) => {
            clearTimeout(requestTimers.get(key))
            requestTimers.delete(key)
        }
        const clearFrame = (frameId: string) => {
            clearTimer(frameId)
            if (mounted.current) setFrames((old) => old.filter((f) => f.id !== frameId))
        }
        const clearAll = () => {
            for (const timer of requestTimers.values()) clearTimeout(timer)
            requestTimers.clear()
            if (mounted.current) setFrames([])
        }
        const addFrame = (entry: IncomingVisual) => {
            clearTimer(entry.id)
            if (mounted.current) setFrames((old) => [...old.filter((f) => f.id !== entry.id), entry])
            requestTimers.set(
                entry.id,
                setTimeout(() => clearFrame(entry.id), Math.max(1, entry.expires - Date.now())),
            )
        }
        const onSignal = (signal: Signal) => {
            const cfg = config.current
            if (
                disposed ||
                disconnected ||
                signal.campaignId !== cfg.id ||
                signal.sceneId !== cfg.sceneId ||
                signal.version !== cfg.publication ||
                signal.accessVersion !== cfg.accessVersion ||
                signal.memberId === cfg.member
            )
                return
            if (!signal.focus && signal.sequence <= (seen.get(signal.memberId) ?? 0)) return
            if (signal.cancel) {
                seen.set(signal.memberId, Math.max(seen.get(signal.memberId) ?? 0, signal.sequence))
                clearFrame(signal.memberId)
                return
            }
            if (signal.focus) {
                if (focusSeen.has(signal.focus) || signal.sequence <= newestFocus) return
                newestFocus = signal.sequence
                focusSeen.clear()
                focusSeen.add(signal.focus)
                const commandId = signal.focus,
                    currentEpoch = epoch
                viFocusFetch(commandId, currentEpoch, signal.memberId)
                return
            }
            const memberId = signal.memberId,
                requestEpoch = epoch,
                requested = performance.now(),
                expectedSequence = signal.sequence
            void api
                .get<{ data: GestureFrame | null }>(`${cfg.base}/gestures/${encodeURIComponent(memberId)}`)
                .then(({ data }) => {
                    if (disposed || requestEpoch !== epoch) return
                    const f = data.data
                    if (
                        !f ||
                        f.campaignId !== cfg.id ||
                        f.sceneId !== cfg.sceneId ||
                        f.version !== cfg.publication ||
                        f.accessVersion !== cfg.accessVersion ||
                        f.memberId !== memberId ||
                        f.cancel ||
                        !f.visual ||
                        f.sequence <= (seen.get(memberId) ?? 0) ||
                        f.sequence < expectedSequence
                    )
                        return
                    const age = Math.max(performance.now() - requested, f.deliveredAt - f.at),
                        remaining = GESTURE_TTL - age
                    if (!Number.isFinite(remaining) || remaining <= 0) return
                    seen.set(memberId, f.sequence)
                    addFrame({
                        id: memberId,
                        memberId,
                        visual: f.visual,
                        at: Date.now(),
                        expires: Date.now() + remaining,
                        sequence: f.sequence,
                    })
                })
                .catch(() => {
                    if (!disposed && mounted.current) setOffline(true)
                })
        }
        const viFocusFetch = (commandId: string, currentEpoch: number, sender: string) => {
            const cfg = config.current,
                requested = performance.now()
            void api
                .get<{ data: FocusFrame | null }>(`${cfg.base}/focus/${commandId}`)
                .then(({ data }) => {
                    if (disposed || currentEpoch !== epoch || !focusSeen.has(commandId)) return
                    const f = data.data
                    if (
                        !f ||
                        f.campaignId !== cfg.id ||
                        f.sceneId !== cfg.sceneId ||
                        f.version !== cfg.publication ||
                        f.accessVersion !== cfg.accessVersion ||
                        f.focus !== commandId ||
                        f.memberId !== sender
                    )
                        return
                    const age = Math.max(performance.now() - requested, f.deliveredAt - f.at),
                        remaining = GESTURE_TTL - age
                    if (!Number.isFinite(remaining) || remaining <= 0) return
                    const now = Date.now(),
                        expires = now + remaining
                    clearTimer("focus")
                    if (mounted.current)
                        setFrames((old) => [
                            ...old.filter((x) => !x.id.startsWith("focus:")),
                            {
                                id: `focus:${commandId}`,
                                memberId: f.memberId,
                                visual: { kind: "focus", at: f.point },
                                at: now,
                                expires,
                                sequence: f.sequence,
                            },
                        ])
                    requestTimers.set(
                        "focus",
                        setTimeout(() => {
                            if (mounted.current) setFrames((old) => old.filter((f) => !f.id.startsWith("focus:")))
                        }, remaining),
                    )
                    const ctrl = controlRef.current
                    if (ctrl) ctrl.centerOn(f.point, expires)
                    else pendingFocus.current = { at: f.point, expires }
                })
                .catch(() => {
                    if (!disposed && mounted.current) setOffline(true)
                })
        }
        const drawingsChanged = () => {
            if (!disposed) config.current.onDrawingsChanged?.()
        }
        const synchronized = () => {
            disconnected = false
            epoch++
            clearAll()
            drawingsChanged()
            if (mounted.current) setOffline(false)
        }
        const lost = () => {
            disconnected = true
            epoch++
            generation.current++
            pendingFocus.current = null
            controlRef.current?.discardFocus?.()
            controlRef.current?.cancel?.()
            setLocalFocus(null)
            cancelActive()
            clearAll()
            setOffline(true)
        }
        connection.bind("state_change", lost)
        channel.bind("pusher:subscription_error", lost)
        channel.bind(events.tools, onSignal)
        channel.bind(events.drawings, drawingsChanged)
        channel.bind("pusher:subscription_succeeded", synchronized)
        return () => {
            disposed = true
            connection.unbind("state_change", lost)
            channel.unbind("pusher:subscription_error", lost)
            epoch++
            clearAll()
            channel.unbind(events.tools, onSignal)
            channel.unbind(events.drawings, drawingsChanged)
            channel.unbind("pusher:subscription_succeeded", synchronized)
            releaseChannel(campaignsUserChannel(user))
        }
    }, [user, draft, paused, available, id, member, sceneId, publication, accessVersion, cancelActive])

    useEffect(() => {
        return () => {
            generation.current++
            pendingFocus.current = null
            controlRef.current?.discardFocus?.()
            setLocalFocus(null)
            cancelActive()
            clearTimeout(localTimer.current)
            clearTimeout(focusTimer.current)
        }
    }, [cancelActive, sceneId, publication, accessVersion, draft, paused])

    const sendFocus = useCallback(
        async (at: Point) => {
            if (draft || paused) return false
            const epoch = generation.current
            try {
                const response = await api.post<{
                    data: { commandId: string; synced: boolean }
                }>(`${base}/focus`, { at }, { headers })
                if (epoch !== generation.current || !mounted.current) return false
                const now = Date.now()
                clearTimeout(focusTimer.current)
                setLocalFocus({
                    visual: { kind: "focus", at },
                    at: now,
                    expires: now + GESTURE_TTL,
                })
                focusTimer.current = setTimeout(() => {
                    if (mounted.current) setLocalFocus(null)
                }, GESTURE_TTL)
                if (mounted.current) setOffline(!response.data.data.synced)
                return response.data.data.synced
            } catch {
                if (mounted.current) setOffline(true)
                return false
            }
        },
        [base, draft, paused, headers],
    )

    useEffect(() => {
        if (!room || paused) return
        const timers = new Map<string, ReturnType<typeof setTimeout>>()
        room.cancelCapture = () => {
            controlRef.current?.cancel()
            // O rascunho do toque fica sem dedo na tela entre um ponto e outro: `cancel` não o alcança.
            controlRef.current?.interrupt?.()
            controlRef.current?.discardFocus?.()
            clearTimeout(localTimer.current)
            setLocal(null)
            setLocalFocus(null)
        }
        room.finishVisual = (operation, entry) => {
            const key = `operation:${operation}`
            setFrames((old) => {
                const remaining = old.filter((f) => f.id !== key && !(entry && f.id === entry.memberId && f.session === entry.session))
                return entry ? [...remaining, entry] : remaining.length === old.length ? old : remaining
            })
        }
        room.visual = (entry, id) => {
            if (!id) {
                setFrames([])
                return
            }
            clearTimeout(timers.get(id))
            setFrames((old) => [...old.filter((f) => f.id !== id), ...(entry ? [entry] : [])])
            if (entry?.visual.kind === "focus") controlRef.current?.centerOn(entry.visual.at, entry.expires)
            if (entry)
                timers.set(
                    id,
                    setTimeout(() => setFrames((old) => old.filter((f) => f !== entry)), 1500),
                )
        }
        return () => {
            room.visual = undefined
            room.cancelCapture = undefined
            room.finishVisual = undefined
            room.end()
            timers.forEach(clearTimeout)
            setFrames([])
        }
    }, [room, paused])
    // Aguarde o render com a revisão oficial antes de retirar o traço do Canvas.
    useLayoutEffect(() => {
        room?.drawingsRendered(drawingRevision)
    }, [room, drawingRevision])
    if (room) {
        const show = (visual: Visual) => {
            clearTimeout(localTimer.current)
            setLocal({ visual, at: Date.now(), expires: Date.now() + 1500 })
        }
        const pulse = (visual: Visual) => {
            show(visual)
            room.begin(visual)
            localTimer.current = setTimeout(() => setLocal(null), 1500)
        }
        return {
            frames,
            local,
            localFocus,
            offline: !room.ready,
            localName: () => room.actingName(),
            begin: (v: Visual) => {
                show(v)
                room.begin(v)
            },
            update: (v: Visual) => {
                show(v)
                room.update(v)
            },
            end: (v?: Visual) => {
                if (v) pulse(v)
                else {
                    setLocal(null)
                    room.end()
                }
            },
            sendFocus: async (at: Point) => {
                pulse({ kind: "focus", at })
                return room.ready
            },
        }
    }
    return {
        frames,
        local,
        localFocus,
        offline: !available || offline,
        localName: (): string | undefined => undefined,
        begin,
        update,
        end,
        sendFocus,
    }
}

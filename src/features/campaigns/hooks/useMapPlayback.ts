import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useReducedMotion } from "framer-motion"
import { isAxiosError } from "axios"
import { api, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Control } from "../components/maps/MapViewport"
import type { MapVideo } from "../maps/schema"
import {
    applyPlayback,
    betterClock,
    initialPlayback,
    latestPlayback,
    type MapPlaybackView,
    type PlaybackCommand,
    type PlaybackRequest,
    type ServerClock,
    type SyncedPlayback,
} from "../maps/playback"
import { playMap, type VideoStatus } from "../maps/video"
import type { TableSession } from "../table/realtime/session"
import { useQuality } from "../table/quality"

const LOST = "Não foi possível confirmar com a mesa. Tente novamente."
/** O relógio é medido algumas vezes: durante a carga da mesa, a primeira resposta costuma atrasar. */
const MEASURES = [0, 1500, 5000]
const KEY = "dndicas:campaign-map-still"
const listeners = new Set<() => void>()
const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}
let memory: string | null = null
const read = () => {
    try {
        return localStorage.getItem(KEY)
    } catch {
        return memory
    }
}
/** Escolha deste aparelho. Sem escolha, vale "reduzir movimento"; a qualidade Baixa sempre usa a imagem estática. */
function useStill() {
    const saved = useSyncExternalStore(subscribe, read, () => null),
        reduced = useReducedMotion(),
        { quality, effects } = useQuality()
    const set = useCallback((still: boolean) => {
        memory = String(still)
        try {
            localStorage.setItem(KEY, memory)
        } catch {
            // Sem armazenamento, a escolha vale até fechar a página.
        }
        listeners.forEach((notify) => notify())
    }, [])
    return { still: !effects.video || (saved ? saved === "true" : !!reduced), forced: !effects.video, /** Quem tirou o vídeo foi a falta de memória, e não a escolha da pessoa. */ spared: !effects.video && quality !== "low", set }
}
function listen(room: TableSession, listener: NonNullable<TableSession["playback"]>) {
    room.playback = listener
    return () => {
        if (room.playback === listener) room.playback = undefined
    }
}
type Playing = { state?: SyncedPlayback | (ReturnType<typeof initialPlayback> & { offset: number }) }
function usePlayer(control: Control | null, video: MapVideo | undefined, { state }: Playing) {
    const choice = useStill(),
        [attempt, again] = useState(0),
        [reported, report] = useState<{ load: string; status: VideoStatus }>()
    const player = useRef<ReturnType<typeof playMap>>(undefined),
        latest = useRef(state)
    const url = choice.still ? undefined : video?.url,
        load = `${attempt}:${url}`
    useEffect(() => {
        if (!control || !url) return
        const current = playMap(
            control,
            async (signal) => {
                // O endereço já traz o caminho base da aplicação, que a base do axios repetiria.
                const { data } = await api.get<Blob>(url, { baseURL: "", responseType: "blob", signal })
                return data
            },
            (status) => report({ load, status }),
        )
        player.current = current
        if (latest.current) current.apply(latest.current)
        return () => {
            current.destroy()
            player.current = undefined
        }
    }, [control, url, load])
    useEffect(() => {
        latest.current = state
        if (state) player.current?.apply(state)
    }, [state])
    return { ...choice, status: reported?.load === load ? reported.status : "loading", retry: () => again((n) => n + 1) }
}

/** Reprodução na mesa: o estado vem do servidor e só o mestre comanda. */
export function useMapPlayback({
    campaignId,
    sceneId,
    video,
    control,
    room,
    paused,
}: {
    campaignId: string
    sceneId: string
    video?: MapVideo
    control: Control | null
    room: TableSession | null
    paused: boolean
}) {
    const path = `/campaigns/${campaignId}/table/playback`,
        enabled = !!video
    const [state, setState] = useState<SyncedPlayback>(),
        [error, fail] = useState<string>(),
        [busy, wait] = useState(false)
    const latest = useRef<SyncedPlayback>(undefined),
        session = useRef(room),
        sending = useRef(false)
    const clock = useRef<ServerClock>(undefined)
    const receive = useCallback(
        (view: MapPlaybackView, readAt = Date.now(), sentAt?: number) => {
            if (view.sceneId !== sceneId) return
            // Pelo relógio do servidor, a mesa inteira calcula o mesmo quadro.
            clock.current = betterClock(clock.current, view.now, readAt, sentAt)
            latest.current = latestPlayback(latest.current, { ...view, offset: clock.current.offset })
            setState(latest.current)
        },
        [sceneId],
    )
    const refresh = useCallback(async () => {
        try {
            const sentAt = Date.now(),
                { data } = await api.get<{ data: MapPlaybackView | null }>(path, { params: { scene: sceneId } })
            if (data.data) receive(data.data, Date.now(), sentAt)
        } catch {
            /* A reconexão ou o próximo aviso lê de novo. */
        }
    }, [path, receive, sceneId])
    useEffect(() => {
        session.current = room
        if (!room || !enabled) return
        const last = room.playbackState
        if (last) receive(last.state, last.at)
        return listen(room, (view) => receive(view))
    }, [room, enabled, receive])
    const live = !!room?.ready
    useEffect(() => {
        if (!enabled || paused) return
        const timers = MEASURES.map((delay) => setTimeout(() => void refresh(), delay))
        return () => timers.forEach(clearTimeout)
    }, [enabled, paused, live, refresh])
    useEffect(() => {
        if (!enabled) return
        const back = () => {
            if (document.hidden) return
            // O relógio do aparelho pode ter mudado enquanto ele dormia.
            clock.current = undefined
            void refresh()
        }
        const notice = (event: Event) => {
            const detail = (event as CustomEvent<{ campaignId?: string; sceneId?: string; revision?: number }>).detail
            if (detail.campaignId && (detail.campaignId !== campaignId || detail.sceneId !== sceneId)) return
            if (detail.revision !== undefined && (latest.current?.revision ?? -1) >= detail.revision) return
            void refresh()
        }
        window.addEventListener("campaign-playback", notice)
        window.addEventListener("online", back)
        document.addEventListener("visibilitychange", back)
        return () => {
            window.removeEventListener("campaign-playback", notice)
            window.removeEventListener("online", back)
            document.removeEventListener("visibilitychange", back)
        }
    }, [enabled, campaignId, sceneId, refresh])
    const command = useCallback(
        async (cmd: PlaybackCommand) => {
            if (sending.current || !latest.current) return
            sending.current = true
            wait(true)
            fail(undefined)
            const request: PlaybackRequest = { operation: randomId(), sceneId, revision: latest.current.revision, cmd }
            try {
                const reply = await session.current?.playbackCommand(request)
                if (reply?.state) receive(reply.state)
                if (reply?.type === "playback-ack") return
                if (reply?.error) return fail(reply.error)
                // A sala não respondeu ou não sabe se gravou: o mesmo pedido, por HTTP, não vale duas vezes.
                const sentAt = Date.now()
                const { data } = await api.post<{ data: { state: MapPlaybackView } }>(path, request)
                receive(data.data.state, Date.now(), sentAt)
            } catch (failure) {
                const details = isAxiosError(failure)
                    ? (failure.response?.data as { details?: { state?: MapPlaybackView } } | undefined)?.details
                    : undefined
                if (details?.state) receive(details.state)
                else void refresh()
                fail(apiErrorMessage(failure, LOST))
            } finally {
                sending.current = false
                wait(false)
            }
        },
        [path, receive, refresh, sceneId],
    )
    return { ...usePlayer(control, video, { state }), state, command, busy, error }
}
/** Reprodução só nesta janela, para calibrar a grade ou preparar a cena. */
export function useLocalPlayback(control: Control | null, video: MapVideo | undefined, fallback?: ReturnType<typeof useMapPlayback>) {
    const durationMs = video?.durationMs
    const [opened] = useState(() => Date.now()),
        [changed, set] = useState<ReturnType<typeof initialPlayback>>()
    const base = changed?.durationMs === durationMs ? changed : undefined
    const state = useMemo(
        () => (durationMs ? { ...(base ?? initialPlayback(durationMs, opened)), offset: 0 } : undefined),
        [durationMs, base, opened],
    )
    const player = usePlayer(control, fallback ? undefined : video, { state })
    if (fallback) return fallback
    return {
        ...player,
        state,
        busy: false,
        error: undefined,
        command: async (cmd: PlaybackCommand) => {
            if (state) set(applyPlayback(state, cmd, Date.now()))
        },
    }
}
export type MapVideoState = Omit<ReturnType<typeof useMapPlayback>, "state"> & { state?: Pick<SyncedPlayback, "status" | "loop" | "positionMs" | "startedAt" | "durationMs" | "revision" | "offset"> }

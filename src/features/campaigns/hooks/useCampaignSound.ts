import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, apiErrorCode, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { TableSession } from "../table/realtime/session"
import { channels, type CampaignTrack, type Channel, type Kind, type SoundCommand, type SoundEffect, type SoundReply, type SoundRequest, type SoundView, type TrackFields } from "../sound/schema"
import { latestSound, type SyncedSound } from "../sound/playback"
import { browserIO, silentHeard, SoundEngine, type Heard } from "../sound/engine"
import { personalKey, readPersonal, savePersonal, type Personal } from "../sound/preferences"
import { holdSoundTab } from "../sound/tab"

const TICK = 2000
/** As falas têm pausas curtas: o som só volta depois de um instante de silêncio. */
const SPEECH_HOLD = 700
const LOST = "Não foi possível confirmar com a mesa. Tente novamente."

/** Sem campanha, é o pedido de releitura de quem voltou a assinar o canal. */
type SoundNoticeDetail = { campaignId?: string; revisions?: Record<Channel, number>; effect?: SoundEffect }

function listen(room: TableSession, listener: NonNullable<TableSession["sound"]>) {
    room.sound = listener
    return () => {
        room.sound = undefined
    }
}

export function useCampaignSound(campaign: Campaign, room: TableSession | null | undefined, paused: boolean, speaking: boolean) {
    const base = `/campaigns/${campaign.id}/sound`
    const [state, setState] = useState<SyncedSound>(),
        [heard, setHeard] = useState<Heard>(silentHeard),
        [error, setError] = useState<string>(),
        [volumes, setVolumes] = useState<Partial<Record<Channel, number>>>({}),
        [busy, setBusy] = useState(0)
    const key = personalKey(campaign.id, campaign.me.id)
    const [personal, setPersonal] = useState(() => readPersonal(key))
    const latest = useRef<SyncedSound>(undefined),
        engine = useRef<SoundEngine>(undefined),
        tab = useRef<ReturnType<typeof holdSoundTab>>(undefined),
        preferences = useRef(personal)

    const receive = useCallback((view: SoundView, sentAt = Date.now()) => {
        // Relógio do servidor no meio do trajeto: a mesa inteira calcula a mesma posição.
        const offset = view.now - (sentAt + Date.now()) / 2
        latest.current = latestSound(latest.current, { ...view, offset })
        setState(latest.current)
        engine.current?.apply(latest.current)
    }, [])

    useEffect(() => {
        const current = new SoundEngine(
            browserIO(async ({ id, version }, signal) => {
                const { data } = await api.get<Blob>(`${base}/files/${id}`, { params: { v: version }, responseType: "blob", signal })
                return data
            }),
            setHeard,
        )
        engine.current = current
        current.setPersonal(preferences.current)
        if (latest.current) current.apply(latest.current)
        const lock = (tab.current = holdSoundTab(`campaign-sound:${campaign.id}:${campaign.me.id}`, (mine) => current.setActive(mine)))
        const gesture = () => {
                // Sem Web Audio (navegador antigo ou teste), a mesa segue sem som.
                if (typeof AudioContext !== "undefined") current.unlock()
            },
            tick = () => current.tick()
        const timer = setInterval(tick, TICK)
        for (const type of ["click", "keydown"]) document.addEventListener(type, gesture, true)
        document.addEventListener("visibilitychange", tick)
        return () => {
            clearInterval(timer)
            for (const type of ["click", "keydown"]) document.removeEventListener(type, gesture, true)
            document.removeEventListener("visibilitychange", tick)
            lock.close()
            current.dispose()
            engine.current = undefined
        }
    }, [base, campaign.id, campaign.me.id])

    /** Um pedido por vez; avisos durante a leitura pedem só mais uma. */
    const reading = useRef<{ again: boolean }>(undefined)
    const refresh = useCallback(async () => {
        if (reading.current) {
            reading.current.again = true
            return
        }
        const run = (reading.current = { again: false })
        do {
            run.again = false
            try {
                const sentAt = Date.now()
                receive((await api.get<{ data: SoundView }>(base)).data.data, sentAt)
            } catch {
                /* A reconexão ou o próximo aviso lê de novo. */
            }
        } while (run.again)
        reading.current = undefined
    }, [base, receive])

    const live = !!room?.ready
    useEffect(() => {
        if (!paused && !live) void refresh()
    }, [paused, live, refresh])
    useEffect(() => {
        const back = () => {
            if (!document.hidden) void refresh()
        }
        const notice = (event: Event) => {
            const { campaignId, revisions, effect } = (event as CustomEvent<SoundNoticeDetail>).detail
            if (campaignId && campaignId !== campaign.id) return
            if (effect) return void engine.current?.effect(effect)
            // A sala costuma chegar antes: com estas revisões já aplicadas, não há o que ler.
            const known = latest.current?.channels
            if (known && revisions && channels.every((name) => known[name].revision >= revisions[name])) return
            void refresh()
        }
        window.addEventListener("campaign-sound", notice)
        window.addEventListener("online", back)
        document.addEventListener("visibilitychange", back)
        return () => {
            window.removeEventListener("campaign-sound", notice)
            window.removeEventListener("online", back)
            document.removeEventListener("visibilitychange", back)
        }
    }, [campaign.id, refresh])
    const session = useRef(room)
    useEffect(() => {
        session.current = room
        if (!room) return
        return listen(room, (event) => {
            if (event.type === "sound-state") receive(event.state)
            else void engine.current?.effect(event.effect)
        })
    }, [room, receive])

    useEffect(() => {
        const timer = setTimeout(() => engine.current?.setDucked(speaking), speaking ? 0 : SPEECH_HOLD)
        return () => clearTimeout(timer)
    }, [speaking])
    const adjust = useCallback(
        (next: Personal) => {
            preferences.current = next
            setPersonal(next)
            savePersonal(key, next)
            engine.current?.setPersonal(next)
        },
        [key],
    )

    // Um comando por vez, cada um com a revisão mais recente do canal. Arrastar o volume troca o que ainda espera.
    const queue = useRef<SoundCommand[]>([]),
        sending = useRef(false)
    const deliver = useCallback(
        async (cmd: SoundCommand) => {
            const request: SoundRequest = {
                operation: randomId(),
                cmd,
                ...(cmd.action === "effect" ? {} : { revision: latest.current?.channels[cmd.channel].revision ?? 0 }),
            }
            const accept = ({ state, effect }: SoundReply, sentAt?: number) => {
                receive(state, sentAt)
                if (effect) void engine.current?.effect(effect)
            }
            const reply = await session.current?.soundCommand(request)
            if (reply?.type === "sound-ack") return accept(reply)
            if (reply?.error) {
                if (reply.state) receive(reply.state)
                return setError(reply.error)
            }
            try {
                const sentAt = Date.now()
                accept((await api.post<{ data: SoundReply }>(`${base}/commands`, request)).data.data, sentAt)
            } catch (failure) {
                const details = isAxiosError(failure) ? (failure.response?.data as { details?: { state?: SoundView } })?.details : undefined
                if (details?.state) receive(details.state)
                else void refresh()
                setError(apiErrorMessage(failure, LOST))
            }
        },
        [base, receive, refresh],
    )
    const command = useCallback(
        async (cmd: SoundCommand) => {
            setError(undefined)
            if (cmd.action === "volume") {
                setVolumes((current) => ({ ...current, [cmd.channel]: cmd.volume }))
                const waiting = queue.current.findIndex((other) => other.action === "volume" && other.channel === cmd.channel)
                if (waiting >= 0) queue.current.splice(waiting, 1)
            }
            queue.current.push(cmd)
            if (sending.current) return
            sending.current = true
            setBusy(1)
            for (let next = queue.current.shift(); next; next = queue.current.shift()) {
                await deliver(next)
                const { action } = next,
                    channel = action === "effect" ? undefined : next.channel
                if (action === "volume" && !queue.current.some((other) => other.action === "volume" && other.channel === channel))
                    setVolumes((current) => ({ ...current, [channel!]: undefined }))
            }
            sending.current = false
            setBusy(0)
        },
        [deliver],
    )
    const channelViews = useMemo(
        () =>
            state &&
            (Object.fromEntries(
                channels.map((name) => [name, { ...state.channels[name], volume: volumes[name] ?? state.channels[name].volume }]),
            ) as SyncedSound["channels"]),
        [state, volumes],
    )
    return {
        channels: channelViews,
        offset: state?.offset ?? 0,
        heard,
        personal,
        adjust,
        command,
        busy: busy > 0,
        error,
        dismiss: () => setError(undefined),
        retry: (name: Channel) => engine.current?.retry(name),
        activate: () => engine.current?.unlock(),
        takeTab: () => tab.current?.take(),
    }
}
export type CampaignSoundState = ReturnType<typeof useCampaignSound>

export type TrackLibrary = { items: CampaignTrack[]; used: number; quota: number }
/** Biblioteca de som da campanha: só o mestre consulta e altera. */
export function useSoundTracks(campaign: Campaign) {
    const base = `/campaigns/${campaign.id}/sound/tracks`,
        client = useQueryClient(),
        queryKey = ["campaigns", campaign.me.userId, campaign.id, "sound-tracks"]
    const list = useQuery({ queryKey, queryFn: async () => (await api.get<{ data: TrackLibrary }>(base)).data.data })
    const refresh = () => client.invalidateQueries({ queryKey })
    const stale = (failure: unknown) => {
        if (apiErrorCode(failure) === "SOUND_STALE") void refresh()
    }
    const upload = useMutation({
        mutationFn: async ({ file, title, kind, operation, progress }: { file: File; title: string; kind: Kind; operation: string; progress: (percent: number) => void }) =>
            (
                await api.post<{ data: CampaignTrack }>(base, file, {
                    params: { title, kind },
                    headers: { "Content-Type": "application/octet-stream", "X-Operation": operation },
                    onUploadProgress: ({ loaded, total }) => progress(total ? Math.round((loaded / total) * 100) : 0),
                })
            ).data.data,
        onSuccess: refresh,
    })
    const edit = useMutation({
        mutationFn: ({ id, revision, fields }: { id: string; revision: number; fields: TrackFields }) =>
            api.patch(`${base}/${id}`, fields, { headers: { "If-Match": String(revision) } }),
        onSuccess: refresh,
        onError: stale,
    })
    const remove = useMutation({
        mutationFn: ({ id, revision }: { id: string; revision: number }) => api.delete(`${base}/${id}`, { headers: { "If-Match": String(revision) } }),
        onSuccess: refresh,
        onError: stale,
    })
    return { list, upload, edit, remove }
}

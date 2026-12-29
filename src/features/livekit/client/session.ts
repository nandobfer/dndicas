import type { RemoteAudioTrack, Room, Track } from "livekit-client"
import type { CampaignCallAccess } from "../types"
import { capture } from "./capture"
import { screenShare } from "./screen-share"

export interface Peer {
    identity: string
    local: boolean
    mic: boolean
    speaking?: boolean
    video?: Track
    /** Tela compartilhada. */
    screen?: Track
    audio?: RemoteAudioTrack
    audioContext?: AudioContext
}
export interface Snapshot {
    peers: Peer[]
    blocked: boolean
    reconnecting: boolean
}
export function mediaError(e: unknown, device: string) {
    const name = e && typeof e === "object" && "name" in e ? e.name : ""
    if (name === "NotAllowedError" || name === "SecurityError")
        return `Permissão de ${device} negada. Libere o acesso no navegador e tente novamente.`
    if (name === "NotFoundError" || name === "OverconstrainedError") return `Nenhum dispositivo de ${device} encontrado.`
    if (name === "NotReadableError") return `Dispositivo de ${device} ocupado. Feche outros aplicativos e tente novamente.`
    return `Não foi possível usar ${device}. Confira o dispositivo e tente novamente.`
}
export function session(
    signal: AbortSignal,
    update: (s: Snapshot) => void,
    ended: (reason: "duplicate" | "removed" | "lost") => void,
    /** O microfone parou sem a pessoa pedir. */
    interrupted: () => void = () => {},
) {
    let room: Room | undefined
    let mix: AudioContext | undefined
    let outputSelection = false
    let mic: ReturnType<typeof capture> | undefined, camera: ReturnType<typeof capture> | undefined, screen: ReturnType<typeof screenShare> | undefined
    let reconnecting = () => false
    let only = false,
        // A mudança para Somente áudio começou: nenhuma imagem nova entra.
        closing = false
    let refresh = () => {}
    let lost: (kind: MediaDeviceKind) => void = () => {}
    function close() {
        const context = mix
        mix = undefined
        if (context) {
            context.onstatechange = null
            void context.close().catch(() => {})
        }
        const r = room
        if (!r) return
        room = undefined
        mic?.stop()
        camera?.stop()
        void screen?.stop().catch(() => {})
        mic = camera = screen = undefined
        refresh = () => {}
        r.removeAllListeners()
        for (const pub of r.localParticipant.getTrackPublications()) pub.track?.stop()
        void r.disconnect().catch(() => {})
    }
    signal.addEventListener("abort", close, { once: true })
    return {
        async connect(g: CampaignCallAccess) {
            const {
                Room,
                RoomEvent: E,
                Track,
                RemoteAudioTrack,
                DisconnectReason,
                ConnectionState,
                supportsAudioOutputSelection,
            } = await import("livekit-client")
            signal.throwIfAborted()
            // WebKit precisa de ganho por faixa. Onde há seleção de saída, preserve o roteamento pelos elementos.
            outputSelection = supportsAudioOutputSelection()
            mix = outputSelection ? undefined : new AudioContext()
            const r = (room = new Room({ adaptiveStream: true, dynacast: true, webAudioMix: mix ? { audioContext: mix } : false }))
            reconnecting = () => r.state === ConnectionState.Reconnecting || r.state === ConnectionState.SignalReconnecting
            const missing = () => {
                interrupted()
                lost("audioinput")
            }
            mic = capture(r, Track.Source.Microphone, "audioinput", missing, () => interrupted(), () => refresh())
            screen = screenShare(r, Track.Source.ScreenShare)
            camera = capture(r, Track.Source.Camera, "videoinput", () => lost("videoinput"))
            const subscribe = () => {
                for (const p of r.remoteParticipants.values()) {
                    for (const source of [Track.Source.Camera, Track.Source.ScreenShare]) {
                        const pub = p.getTrackPublication(source)
                        if (pub && pub.isDesired === only) pub.setSubscribed(!only)
                    }
                }
            }
            r.on(E.TrackMuted, (pub, p) => {
                if (p === r.localParticipant && pub.source === Track.Source.Microphone) mic?.muted()
            })
            // Antes de o SDK republicar as faixas: a conexão volta com o microfone desligado e sem a tela.
            const drop = () => {
                void mic?.set(false).catch(() => {})
                void screen?.stop().catch(() => {})
                interrupted()
            }
            for (const event of [E.Reconnecting, E.SignalReconnecting]) r.on(event, drop)
            let connected = false
            const sync = () => {
                if (signal.aborted || room !== r || !connected) return
                const peers = [r.localParticipant, ...r.remoteParticipants.values()].map((p) => {
                    const audio = p !== r.localParticipant ? p.getTrackPublication(Track.Source.Microphone)?.track : undefined
                    return {
                        identity: p.identity,
                        local: p === r.localParticipant,
                        speaking: p.isSpeaking,
                        mic: p.isMicrophoneEnabled && !(p === r.localParticipant && p.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack.muted),
                        video: !only && p.isCameraEnabled ? p.getTrackPublication(Track.Source.Camera)?.track : undefined,
                        screen: only ? undefined : p.getTrackPublication(Track.Source.ScreenShare)?.track,
                        audio: audio instanceof RemoteAudioTrack ? audio : undefined,
                        audioContext: mix,
                    }
                })
                update({
                    peers,
                    blocked: !r.canPlaybackAudio || (!!mix && mix.state !== "running"),
                    reconnecting: reconnecting(),
                })
            }
            if (mix) mix.onstatechange = sync
            refresh = () => {
                subscribe()
                sync()
            }
            for (const event of [E.TrackPublished, E.TrackUnpublished, E.TrackSubscribed, E.ParticipantConnected, E.Reconnected])
                r.on(event, subscribe)
            for (const event of [
                E.ActiveSpeakersChanged,
                E.TrackPublished,
                E.TrackUnpublished,
                E.ParticipantConnected,
                E.ParticipantDisconnected,
                E.TrackSubscribed,
                E.TrackUnsubscribed,
                E.TrackMuted,
                E.TrackUnmuted,
                E.LocalTrackPublished,
                E.LocalTrackUnpublished,
                E.AudioPlaybackStatusChanged,
                E.Reconnecting,
                E.SignalReconnecting,
                E.Reconnected,
            ])
                r.on(event, sync)
            r.on(E.Disconnected, (reason) => {
                if (connected && room === r && !signal.aborted) {
                    close()
                    ended(
                        reason === DisconnectReason.DUPLICATE_IDENTITY
                            ? "duplicate"
                            : reason === DisconnectReason.PARTICIPANT_REMOVED || reason === DisconnectReason.ROOM_DELETED
                              ? "removed"
                              : "lost",
                    )
                }
            })
            try {
                await r.connect(g.serverUrl, g.token)
            } catch (e) {
                close()
                throw e
            }
            connected = true
            if (signal.aborted) {
                await r.disconnect()
                return
            }
            refresh()
        },
        microphone: (value: boolean) => (value && reconnecting() ? undefined : mic?.set(value)),
        share: (on: boolean) => (on ? (only || closing || reconnecting() ? undefined : screen?.start()) : screen?.stop()),
        async audioOnly(value: boolean) {
            closing = value
            try {
                if (value) await Promise.all([camera?.set(false), screen?.stop()])
                only = value
            } finally {
                closing = false
            }
            refresh()
        },
        get outputSelection() {
            return outputSelection
        },
        device(kind: MediaDeviceKind) {
            return kind === "audioinput" ? mic?.device() : kind === "videoinput" ? camera?.device() : room?.getActiveDevice(kind)
        },
        onLost(callback: typeof lost) {
            lost = callback
        },
        disconnectInput(kind: MediaDeviceKind) {
            const done = (kind === "audioinput" ? mic : camera)?.set(false, "")
            if (kind === "audioinput") interrupted()
            return done
        },
        async select(kind: MediaDeviceKind, id: string) {
            if (kind === "audiooutput") {
                if (!outputSelection || !(await room?.switchActiveDevice(kind, id))) throw Error()
            } else await (kind === "audioinput" ? mic : camera)?.select(id)
        },
        async toggleCamera() {
            if (room && !only && !closing) await camera?.set(!room.localParticipant.isCameraEnabled)
        },
        async listen() {
            // Solicite as duas liberações no próprio gesto, antes de qualquer await.
            const resume = mix && mix.state !== "running" ? mix.resume() : undefined
            await Promise.all([resume, room?.startAudio()])
        },
    }
}

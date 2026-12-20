import type { Room, Track } from "livekit-client"
import type { CampaignCallAccess } from "../types"

export interface Peer {
    identity: string
    local: boolean
    mic: boolean
    video?: Track
    audio?: Track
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
export function session(signal: AbortSignal, update: (s: Snapshot) => void, ended: (reason: "duplicate" | "removed" | "lost") => void) {
    let room: Room | undefined
    function close() {
        const r = room
        if (!r) return
        room = undefined
        r.removeAllListeners()
        for (const pub of r.localParticipant.getTrackPublications()) pub.track?.stop()
        void r.disconnect().catch(() => {})
    }
    signal.addEventListener("abort", close, { once: true })
    return {
        async connect(g: CampaignCallAccess) {
            const { Room, RoomEvent: E, Track, DisconnectReason, ConnectionState } = await import("livekit-client")
            signal.throwIfAborted()
            const r = (room = new Room({ adaptiveStream: true, dynacast: true }))
            let connected = false
            const sync = () => {
                if (signal.aborted || room !== r || !connected) return
                const peers = [r.localParticipant, ...r.remoteParticipants.values()].map((p) => ({
                    identity: p.identity,
                    local: p === r.localParticipant,
                    mic: p.isMicrophoneEnabled,
                    video: p.isCameraEnabled ? p.getTrackPublication(Track.Source.Camera)?.track : undefined,
                    audio: p !== r.localParticipant ? p.getTrackPublication(Track.Source.Microphone)?.track : undefined,
                }))
                update({
                    peers,
                    blocked: !r.canPlaybackAudio,
                    reconnecting: r.state === ConnectionState.Reconnecting || r.state === ConnectionState.SignalReconnecting,
                })
            }
            for (const event of [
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
            sync()
        },
        async toggle(device: "microfone" | "câmera") {
            const p = room?.localParticipant
            if (!p) return
            const pub = await (device === "microfone"
                ? p.setMicrophoneEnabled(!p.isMicrophoneEnabled)
                : p.setCameraEnabled(!p.isCameraEnabled))
            if (signal.aborted) pub?.track?.stop()
        },
        async listen() {
            await room?.startAudio()
        },
    }
}

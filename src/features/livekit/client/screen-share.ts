import type { Room, Track } from "livekit-client"

/** Celulares e parte dos navegadores não capturam a tela. */
export const canShareScreen = () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function"

/** Tela escolhida no seletor do sistema, só a imagem. Nada aqui recomeça sozinho: cada compartilhamento é um pedido da pessoa. */
export function screenShare(room: Room, source: Track.Source) {
    const participant = room.localParticipant
    let generation = 0
    let raw: MediaStreamTrack | undefined
    async function unpublish(track: MediaStreamTrack) {
        track.stop()
        const published = participant.getTrackPublication(source)?.track
        if (published?.mediaStreamTrack === track) await participant.unpublishTrack(published)
    }
    async function stop() {
        generation++
        const track = raw
        raw = undefined
        if (track) await unpublish(track)
    }
    async function start() {
        const stopping = stop(),
            request = generation
        await stopping
        if (request !== generation) return
        let track: MediaStreamTrack
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
            track = stream.getVideoTracks()[0]
        } catch (error) {
            // Fechar o seletor é desistência, não falha.
            if (error && typeof error === "object" && "name" in error && error.name === "NotAllowedError") return
            throw error
        }
        if (request !== generation) return track.stop()
        raw = track
        // A pessoa parou pela barra do sistema, ou a janela compartilhada fechou.
        track.addEventListener("ended", () => void (raw === track && stop().catch(() => {})), { once: true })
        try {
            await participant.publishTrack(track, { source })
        } catch (error) {
            if (raw === track) raw = undefined
            track.stop()
            if (request === generation) throw error
            return
        }
        if (request !== generation) await unpublish(track)
    }
    return { start, stop }
}

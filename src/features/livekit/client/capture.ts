import type { Room, Track } from "livekit-client"

// Faixas fornecidas pela aplicação: o SDK não reinicia a captura em outra entrada ao perder hardware.
export function capture(room: Room, source: Track.Source, kind: "audioinput" | "videoinput", lost: () => void) {
    const participant = room.localParticipant
    const mic = kind === "audioinput"
    let device = "",
        generation = 0,
        disposed = false
    let queue = Promise.resolve()
    // A sala pode já ter removido as publicações ao notificar Disconnected.
    const owned = new Set<MediaStreamTrack>()
    const publication = () => participant.getTrackPublication(source)
    const stop = () => {
        disposed = true
        generation++
        owned.forEach((t) => t.stop())
        owned.clear()
    }
    function set(enabled: boolean, next = device) {
        const request = ++generation
        const stale = () => disposed || request !== generation
        if (!enabled)
            owned.forEach((t) => {
                t.enabled = false
            })
        const work = queue.then(async () => {
            if (stale()) return
            const pub = publication(),
                track = pub?.track
            if (!enabled) {
                if (track) {
                    if (mic && track.mediaStreamTrack.readyState === "live" && next === device) await pub.mute()
                    else {
                        owned.delete(track.mediaStreamTrack)
                        track.stop()
                        await participant.unpublishTrack(track)
                    }
                }
                device = next
                return
            }
            if (track && next === device && track.mediaStreamTrack.readyState === "live") {
                await pub.unmute()
                if (stale()) await pub.mute()
                else track.mediaStreamTrack.enabled = true
                return
            }
            const constraints = next ? { deviceId: { exact: next } } : true
            const stream = await navigator.mediaDevices.getUserMedia(mic ? { audio: constraints } : { video: constraints })
            const raw = stream.getTracks()[0]
            if (stale()) {
                raw.stop()
                return
            }
            owned.add(raw)
            const ended = () => {
                if (disposed || publication()?.track?.mediaStreamTrack !== raw) return
                owned.delete(raw)
                device = ""
                lost()
                void set(false).catch(() => {})
            }
            raw.addEventListener("ended", ended, { once: true })
            try {
                if (track && track.mediaStreamTrack.readyState === "live") {
                    const old = track.mediaStreamTrack
                    await track.replaceTrack(raw, { userProvidedTrack: true })
                    old.stop()
                    owned.delete(old)
                } else {
                    if (track) await participant.unpublishTrack(track)
                    if (stale()) {
                        raw.stop()
                        owned.delete(raw)
                        return
                    }
                    await participant.publishTrack(raw, { source })
                }
                if (disposed) {
                    raw.stop()
                    return
                }
                device = raw.getSettings().deviceId || next
                if (stale()) await publication()?.mute()
                if (raw.readyState === "ended") ended()
            } catch (e) {
                raw.stop()
                owned.delete(raw)
                throw e
            }
        })
        queue = work.catch(() => {})
        return work
    }
    return {
        set,
        stop,
        device: () => device,
        muted: () => {
            generation++
            owned.forEach((t) => {
                t.enabled = false
            })
        },
        select: (id: string) => set(!!publication()?.isEnabled && !publication()?.isMuted, id),
    }
}

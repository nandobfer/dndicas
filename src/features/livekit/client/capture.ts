import type { Room, Track } from "livekit-client"

// Faixas fornecidas pela aplicação: o SDK não reinicia a captura em outra entrada ao perder hardware.
export function capture(room: Room, source: Track.Source, kind: "audioinput" | "videoinput", lost: () => void, interrupted: () => void = () => {}, changed: () => void = () => {}) {
    const participant = room.localParticipant
    const mic = kind === "audioinput"
    let device = "",
        // Escolhido por último, mesmo que a troca ainda não tenha terminado.
        target = "",
        wanted = false,
        muting = 0,
        replacing = false,
        generation = 0,
        disposed = false
    let queue = Promise.resolve()
    // Última entrada capturada e a escolha que ela atende, já antes de a publicação terminar.
    let latest: { raw: MediaStreamTrack; id: string } | undefined
    // A sala pode já ter removido as publicações ao notificar Disconnected.
    const owned = new Set<MediaStreamTrack>()
    const publication = () => participant.getTrackPublication(source)
    const stop = () => {
        disposed = true
        generation++
        owned.forEach((t) => t.stop())
        owned.clear()
    }
    async function mute() {
        muting++
        try {
            await publication()?.mute()
        } finally {
            muting--
        }
    }
    function silence() {
        wanted = false
        generation++
        owned.forEach((t) => {
            t.enabled = false
        })
    }
    const silent = () => new Error("Fonte sem áudio")
    function set(enabled: boolean, choice = target) {
        // Vale a fonte no momento do pedido: na fila, ela poderia voltar antes da vez dele e abrir a fala sozinha.
        if (mic && enabled && !wanted && latest?.id === choice && owned.has(latest.raw) && latest.raw.muted) return Promise.reject(silent())
        const request = ++generation
        wanted = enabled
        target = choice
        const stale = () => disposed || request !== generation
        if (!enabled)
            owned.forEach((t) => {
                t.enabled = false
            })
        // Ao terminar uma troca, o SDK religa a faixa nova conforme o mudo da publicação: ele não pode esperar na fila.
        if (!enabled && replacing) void mute().catch(() => {})
        // Fonte calada pelo sistema: aceitar o pedido deixaria a fala armada para quando ela voltasse.
        const refuse = async (quiet: boolean) => {
            if (quiet) await mute()
            if (!stale()) throw silent()
        }
        const work = queue.then(async () => {
            if (stale()) return
            const next = target
            const pub = publication(),
                track = pub?.track
            if (!enabled) {
                if (track) {
                    if (mic && track.mediaStreamTrack.readyState === "live" && next === device) await mute()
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
                if (mic && track.mediaStreamTrack.muted) return refuse(true)
                await pub.unmute()
                if (stale()) await mute()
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
            if (mic && raw.muted) {
                raw.stop()
                // A entrada anterior continua no ar só se já estava falando.
                return refuse(!!track && !track.mediaStreamTrack.enabled)
            }
            owned.add(raw)
            const previous = latest,
                captured = (latest = { raw, id: next })
            const ended = () => {
                if (disposed || publication()?.track?.mediaStreamTrack !== raw) return
                owned.delete(raw)
                device = ""
                void set(false, "").catch(() => {})
                lost()
            }
            raw.addEventListener("ended", ended, { once: true })
            if (mic) {
                // O sistema calou a fonte sem encerrar a faixa, e o SDK voltaria a enviar sozinho quando ela voltasse.
                raw.addEventListener("mute", () => {
                    if (disposed || !owned.has(raw)) return
                    if (wanted) {
                        void set(false).catch(() => {})
                        interrupted()
                    }
                    changed()
                })
                raw.addEventListener("unmute", () => owned.has(raw) && changed())
            }
            try {
                if (track && track.mediaStreamTrack.readyState === "live") {
                    const old = track.mediaStreamTrack
                    replacing = true
                    try {
                        await track.replaceTrack(raw, { userProvidedTrack: true })
                    } finally {
                        replacing = false
                    }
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
                device = captured.id = raw.getSettings().deviceId || next
                // Sem escolha, o padrão do sistema passa a ser o aparelho que ele entregou: religar não troca a faixa.
                if (target === next) target = device
                // Uma troca anterior pode ter deixado a publicação muda.
                if (!stale() && publication()?.isMuted) await publication()?.unmute()
                if (stale()) await mute()
                if (raw.readyState === "ended") ended()
            } catch (e) {
                raw.stop()
                owned.delete(raw)
                latest = previous
                throw e
            }
        })
        queue = work.catch((e: unknown) => {
            if (stale()) return
            // A troca recusada deixa no ar a entrada anterior, se ela estava aberta.
            const pub = publication(),
                asked = wanted
            wanted = !!pub?.isEnabled && !pub.isMuted
            if (pub?.track || (e && typeof e === "object" && "name" in e && ["NotFoundError", "OverconstrainedError"].includes(String(e.name)))) target = device
            if (asked && !wanted) interrupted()
        })
        return work
    }
    return {
        set,
        stop,
        device: () => device,
        /** A faixa ficou muda. Quando não foi esta captura que pediu, foi o mestre ou o aparelho. */
        muted: () => {
            if (muting || !wanted) return
            silence()
            interrupted()
        },
        select: (id: string) => set(wanted, id),
    }
}

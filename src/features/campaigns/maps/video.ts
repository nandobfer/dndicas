import type { Control } from "../components/maps/MapViewport"
import type { Handle } from "../engine/resources"
import { catchUpRate, PLAYBACK_DRIFT, playbackPosition, settlePlayback, type MapPlayback } from "./playback"

/** `loading`: a imagem estática segue na tela até o primeiro quadro. `blocked`: o navegador espera um toque. */
export type VideoStatus = "loading" | "ready" | "blocked" | "failed"
/** Conferência do quadro local contra o da mesa. */
const TICK = 1000
/** Parado, a diferença de um quadro já aparece. */
const STILL_DRIFT = 20

/**
 * Toca o vídeo sob a luz do visor. O arquivo é baixado inteiro uma vez e repetido localmente; só a posição vem da mesa.
 * Qualquer falha volta à imagem estática, sem mexer em câmera, grade ou tokens.
 */
export function playMap(
    control: Pick<Control, "show" | "refresh" | "still"> & Partial<Pick<Control, "track">>,
    load: (signal: AbortSignal) => Promise<Blob>,
    report: (status: VideoStatus) => void,
) {
    const video = document.createElement("video"),
        abort = new AbortController(),
        { signal } = abort
    let state: (MapPlayback & { offset: number }) | undefined,
        url = "",
        status: VideoStatus = "loading",
        frame = 0,
        size = 0,
        held: Handle | undefined
    video.muted = video.playsInline = true
    video.preload = "auto"
    const say = (next: VideoStatus) => {
        if (signal.aborted || status === next) return
        status = next
        report(next)
    }
    const still = () => {
        const image = control.still()
        if (image) control.show(image)
    }
    const fail = () => {
        if (signal.aborted || status === "failed") return
        video.pause()
        still()
        say("failed")
    }
    function sync() {
        if (signal.aborted || !state || status === "failed" || status === "loading") return
        const now = Date.now() + state.offset,
            current = settlePlayback(state, now),
            playing = current.status === "tocando",
            // O último instante não tem quadro em todos os navegadores.
            target = Math.min(playbackPosition(current, now), Math.max(0, video.duration * 1000 - 1) || Infinity)
        video.loop = current.loop
        let behind = target - video.currentTime * 1000
        // Perto da emenda da repetição, o caminho mais curto passa por ela.
        if (playing && current.loop && Math.abs(behind) > current.durationMs / 2) behind -= Math.sign(behind) * current.durationMs
        const jump = !video.seeking && Math.abs(behind) > (playing ? PLAYBACK_DRIFT : STILL_DRIFT)
        if (jump) video.currentTime = target / 1000
        video.playbackRate = playing && !jump && !video.seeking ? catchUpRate(behind) : 1
        // Aba oculta não gasta bateria; ao voltar, a posição é refeita pelo relógio da mesa.
        if (!playing || document.hidden) return video.pause()
        if (video.paused)
            void video.play().then(
                () => say("ready"),
                (error: unknown) => {
                    if ((error as { name?: string })?.name === "NotAllowedError") say("blocked")
                    // Uma pausa no meio do início (`AbortError`) não é falha.
                    else if ((error as { name?: string })?.name !== "AbortError") fail()
                },
            )
    }
    const repaint = () => !signal.aborted && control.refresh()
    /** Só um quadro novo redesenha o fundo. Sem suporte a isso, acompanha a tela enquanto toca. */
    function follow() {
        if (signal.aborted) return
        repaint()
        frame = "requestVideoFrameCallback" in video ? video.requestVideoFrameCallback(follow) : 0
    }
    function poll() {
        if (signal.aborted || video.paused) return void (frame = 0)
        repaint()
        frame = requestAnimationFrame(poll)
    }
    video.addEventListener("error", fail, { signal })
    video.addEventListener("seeked", repaint, { signal })
    video.addEventListener(
        "loadeddata",
        () => {
            control.show(video)
            // O arquivo inteiro e um quadro: o navegador não informa quantos mantém decodificados.
            held = control.track?.("video", size + video.videoWidth * video.videoHeight * 4)
            say("ready")
            if ("requestVideoFrameCallback" in video) follow()
            else (video as HTMLVideoElement).addEventListener("play", () => !frame && poll(), { signal })
            sync()
        },
        { once: true, signal },
    )
    document.addEventListener("visibilitychange", sync, { signal })
    for (const type of ["click", "keydown"]) document.addEventListener(type, () => status === "blocked" && sync(), { capture: true, signal })
    const timer = setInterval(sync, TICK)
    void load(signal).then(
        (file) => {
            if (signal.aborted) return
            size = file.size
            video.src = url = URL.createObjectURL(file)
            video.load()
        },
        fail,
    )
    return {
        apply(next: MapPlayback & { offset: number }) {
            state = next
            sync()
        },
        destroy() {
            if (signal.aborted) return
            abort.abort()
            clearInterval(timer)
            if ("requestVideoFrameCallback" in video) video.cancelVideoFrameCallback(frame)
            else cancelAnimationFrame(frame)
            video.pause()
            video.removeAttribute("src")
            // Sem isto, o navegador mantém o decodificador até recolher o elemento.
            video.load()
            held?.release()
            if (url) URL.revokeObjectURL(url)
            still()
        },
    }
}

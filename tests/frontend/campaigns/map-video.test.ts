/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { betterClock, initialPlayback, applyPlayback } from "@/features/campaigns/maps/playback"
import { playMap, type VideoStatus } from "@/features/campaigns/maps/video"

const image = new Image()
let video: HTMLVideoElement, playing: boolean, play: ReturnType<typeof vi.fn>, statuses: VideoStatus[]
const control = { show: vi.fn(), refresh: vi.fn(), still: () => image }
beforeEach(() => {
    vi.useFakeTimers({ now: 100_000 })
    vi.clearAllMocks()
    playing = false
    statuses = []
    play = vi.fn(async () => void (playing = true))
    const create = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
        const el = create(tag)
        if (tag !== "video") return el
        video = el as HTMLVideoElement
        let time = 0
        Object.defineProperties(video, {
            paused: { get: () => !playing },
            seeking: { value: false },
            duration: { value: 10 },
            currentTime: { get: () => time, set: (v: number) => (time = v) },
            play: { value: play },
            pause: { value: () => (playing = false) },
            load: { value: () => {}, configurable: true },
        })
        return video
    }) as typeof document.createElement)
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:mapa", revokeObjectURL: vi.fn() }))
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})
const state = { ...initialPlayback(10_000, 97_000), offset: 0 }
async function open(load = async () => new Blob()) {
    const player = playMap(control, load, (s) => statuses.push(s))
    player.apply(state)
    await vi.advanceTimersByTimeAsync(0)
    return player
}
it("troca a imagem estática pelo vídeo no primeiro quadro, já na posição da mesa", async () => {
    const player = await open()
    expect(control.show).not.toHaveBeenCalled()
    video.dispatchEvent(new Event("loadeddata"))
    await vi.advanceTimersByTimeAsync(0)
    expect(control.show).toHaveBeenLastCalledWith(video)
    expect([video.currentTime, playing, video.muted, video.loop]).toEqual([3, true, true, true])
    player.apply({ ...applyPlayback(state, { action: "pause" }, 100_500), offset: 0 })
    expect([video.currentTime, playing]).toEqual([3.5, false])
    player.destroy()
    expect(control.show).toHaveBeenLastCalledWith(image)
})
it("sair solta o decodificador, o arquivo e a conta de memória", async () => {
    const held = { resize: vi.fn(), shown: vi.fn(), release: vi.fn() },
        track = vi.fn(() => held),
        player = playMap({ ...control, track }, async () => new Blob(["1234"]), vi.fn())
    player.apply(state)
    await vi.advanceTimersByTimeAsync(0)
    video.dispatchEvent(new Event("loadeddata"))
    expect(track).toHaveBeenCalledExactlyOnceWith("video", 4 + video.videoWidth * video.videoHeight * 4)
    const load = vi.fn()
    Object.defineProperty(video, "load", { value: load, configurable: true })
    player.destroy()
    expect(video.hasAttribute("src")).toBe(false)
    expect(load).toHaveBeenCalledOnce()
    expect(held.release).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mapa")
})
it("desvio pequeno não salta, nem na virada da repetição", async () => {
    const player = await open()
    video.dispatchEvent(new Event("loadeddata"))
    video.currentTime = 9.9
    player.apply({ ...state, startedAt: 99_900 })
    expect(video.currentTime).toBe(9.9)
    video.currentTime = 5
    await vi.advanceTimersByTimeAsync(1000)
    expect(video.currentTime).toBeCloseTo(1.1)
    player.destroy()
})
it("alcança a mesa pela velocidade quando o atraso não vale um salto", async () => {
    const player = await open()
    video.dispatchEvent(new Event("loadeddata"))
    const at = (time: number, startedAt = 97_000) => {
        video.currentTime = time
        player.apply({ ...state, startedAt })
        return video.playbackRate
    }
    // A mesa está em 3 s.
    expect(at(2.76)).toBeCloseTo(1.08)
    expect(at(3.24)).toBeCloseTo(0.92)
    expect(at(2.65)).toBeCloseTo(1.1)
    expect(at(2.99)).toBe(1)
    // Mesa em 0,1 s, vídeo ainda no fim da volta anterior: está atrasado, não adiantado.
    expect(at(9.86, 99_900)).toBeCloseTo(1.08)
    video.currentTime = 2.76
    player.apply({ ...applyPlayback(state, { action: "pause" }, 100_000), offset: 0 })
    expect(video.playbackRate).toBe(1)
    player.destroy()
})
it("falha no arquivo ou no codec volta à imagem estática", async () => {
    const broken = await open(async () => Promise.reject(Error("rede")))
    expect(statuses).toEqual(["failed"])
    expect(control.show).toHaveBeenLastCalledWith(image)
    broken.destroy()
    statuses = []
    const player = await open()
    video.dispatchEvent(new Event("loadeddata"))
    video.dispatchEvent(new Event("error"))
    expect(statuses.at(-1)).toBe("failed")
    expect([control.show.mock.lastCall![0], playing]).toEqual([image, false])
    player.destroy()
})
it("bloqueado pelo navegador, toca depois de um toque", async () => {
    play.mockRejectedValueOnce(Object.assign(Error(), { name: "NotAllowedError" }))
    const player = await open()
    video.dispatchEvent(new Event("loadeddata"))
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses.at(-1)).toBe("blocked")
    document.body.click()
    await vi.advanceTimersByTimeAsync(0)
    expect([statuses.at(-1), playing]).toEqual(["ready", true])
    player.destroy()
})
it("aba oculta pausa e volta na posição da mesa", async () => {
    const player = await open()
    video.dispatchEvent(new Event("loadeddata"))
    await vi.advanceTimersByTimeAsync(0)
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    document.dispatchEvent(new Event("visibilitychange"))
    expect(playing).toBe(false)
    vi.setSystemTime(102_000)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event("visibilitychange"))
    expect([video.currentTime, playing]).toEqual([5, true])
    player.destroy()
})
it("o relógio da mesa fica com a medida mais precisa e ignora o atraso dos avisos", () => {
    // Servidor 1000 ms à frente. O aviso levou 600 ms para chegar.
    let clock = betterClock(undefined, 11_000, 10_600)
    expect(clock.offset).toBe(400)
    clock = betterClock(clock, 11_100, 10_200, 10_000)
    expect(clock).toEqual({ offset: 1000, error: 100 })
    // Nem outro aviso atrasado nem uma resposta lenta pioram a medida.
    expect(betterClock(clock, 12_000, 11_900)).toBe(clock)
    expect(betterClock(clock, 12_000, 13_000, 11_000)).toBe(clock)
    expect(betterClock(clock, 13_020, 12_040, 12_000).error).toBe(20)
})

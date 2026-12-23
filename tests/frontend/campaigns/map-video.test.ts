/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { initialPlayback, applyPlayback } from "@/features/campaigns/maps/playback"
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
            load: { value: () => {} },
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

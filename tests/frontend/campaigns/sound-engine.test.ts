/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SoundEngine, type Heard, type SoundIO } from "@/features/campaigns/sound/engine"
import { initialChannels, type SyncedSound } from "@/features/campaigns/sound/playback"
import { personalDefaults, personalKey, readPersonal, savePersonal } from "@/features/campaigns/sound/preferences"
import { holdSoundTab } from "@/features/campaigns/sound/tab"
import type { Channel, ChannelState } from "@/features/campaigns/sound/schema"

class Param {
    value = 1
    setTargetAtTime(value: number) {
        this.value = value
    }
}
class Node {
    gain = new Param()
    to?: unknown
    connect(to: unknown) {
        this.to = to
        return to
    }
    disconnect() {}
}
class FakeAudio extends EventTarget {
    paused = true
    ended = false
    loop = false
    currentTime = 0
    duration = 100
    readyState = 0
    preload = ""
    error: unknown = null
    source = ""
    set src(value: string) {
        this.source = value
        this.readyState = 0
        this.currentTime = 0
    }
    load() {
        if (!this.source) return
        queueMicrotask(() => {
            if (broken) this.dispatchEvent(new Event("error"))
            else {
                this.readyState = 1
                this.dispatchEvent(new Event("loadedmetadata"))
            }
        })
    }
    removeAttribute() {
        this.source = ""
    }
    async play() {
        if (denied) throw new DOMException("bloqueado", "NotAllowedError")
        this.paused = false
        this.ended = false
    }
    pause() {
        this.paused = true
    }
}
let broken = false,
    denied = false,
    running = true
let audios: FakeAudio[], gains: Node[], sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[], heard: Heard, engine: SoundEngine
const contextClose = vi.fn()
class FakeContext extends EventTarget {
    state = running ? "running" : "suspended"
    currentTime = 0
    destination = {}
    createGain() {
        const node = new Node()
        gains.push(node)
        return node
    }
    createMediaElementSource() {
        return new Node()
    }
    createBufferSource() {
        const source = Object.assign(new Node(), { start: vi.fn(), stop: vi.fn() })
        sources.push(source)
        return source
    }
    async decodeAudioData() {
        return {}
    }
    async resume() {
        if (!running) return new Promise<void>(() => {})
        this.state = "running"
        this.dispatchEvent(new Event("statechange"))
    }
    close = contextClose
}
const load = vi.fn<SoundIO["load"]>()
// Ordem de criação: geral, efeitos e, por canal, o ganho do canal e os dois toca-discos.
const gainOf = (name: Channel) => gains[name === "musica" ? 2 : 5]!.gain.value
const on = (name: Channel) => audios.slice(name === "musica" ? 0 : 2, name === "musica" ? 2 : 4).filter((a) => !a.paused && a.source.startsWith("blob:"))
const state = (channels: Partial<Record<Channel, Partial<ChannelState>>>): SyncedSound => {
    const base = initialChannels()
    for (const name of ["musica", "ambiente"] as const) Object.assign(base[name], channels[name])
    return { now: Date.now(), offset: 0, channels: base }
}
const track = (trackId: string, over: Partial<ChannelState> = {}): Partial<ChannelState> => ({
    trackId,
    durationMs: 100_000,
    status: "tocando",
    startedAt: Date.now(),
    volume: 50,
    revision: 1,
    ...over,
})
const settleAll = () => vi.advanceTimersByTimeAsync(20)

beforeEach(() => {
    vi.useFakeTimers()
    broken = denied = false
    running = true
    audios = []
    gains = []
    sources = []
    load.mockReset().mockImplementation(async ({ id }) => new Blob([id]))
    contextClose.mockReset()
    engine = new SoundEngine(
        {
            load,
            context: () => new FakeContext() as unknown as AudioContext,
            audio: () => {
                const audio = new FakeAudio()
                audios.push(audio)
                return audio as unknown as HTMLAudioElement
            },
        },
        (next) => (heard = next),
    )
    heard = engine.heard()
})
afterEach(() => {
    engine.dispose()
    vi.useRealTimers()
    localStorage.clear()
})

it("toca os dois canais; mudar um não recarrega nem reinicia o outro", async () => {
    engine.apply(state({ musica: track("a"), ambiente: track("b") }))
    await settleAll()
    expect(heard.channels).toEqual({ musica: "tocando", ambiente: "tocando" })
    const music = on("musica")[0]!
    music.currentTime = 1
    engine.apply(state({ musica: track("a"), ambiente: track("b", { status: "parado", revision: 2 }) }))
    await vi.advanceTimersByTimeAsync(500)
    expect(heard.channels).toEqual({ musica: "tocando", ambiente: "parado" })
    expect(on("musica")[0]).toBe(music)
    expect(music.currentTime).toBe(1)
    expect(load).toHaveBeenCalledTimes(2)
})
it("entra na posição atual da mesa e só corrige desvio grande", async () => {
    engine.apply(state({ musica: track("a", { startedAt: Date.now() - 30_000 }) }))
    await settleAll()
    const el = on("musica")[0]!
    expect(el.currentTime).toBeCloseTo(30, 0)
    el.currentTime = 31
    engine.tick()
    await settleAll()
    expect(el.currentTime).toBe(31)
    el.currentTime = 60
    engine.tick()
    await settleAll()
    expect(el.currentTime).toBeCloseTo(30, 0)
})
it("troca de faixa em transição, sem dois sons depois dela, e pausa e retoma do mesmo ponto", async () => {
    engine.apply(state({ musica: track("a") }))
    await settleAll()
    engine.apply(state({ musica: track("b", { revision: 2 }) }))
    await settleAll()
    expect(on("musica")).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(on("musica")).toHaveLength(1)
    engine.apply(state({ musica: track("b", { status: "pausado", positionMs: 5000, startedAt: null, revision: 3 }) }))
    await vi.advanceTimersByTimeAsync(500)
    expect(on("musica")).toHaveLength(0)
    expect(heard.channels.musica).toBe("pausado")
    engine.apply(state({ musica: track("b", { positionMs: 5000, revision: 4 }) }))
    await settleAll()
    expect(on("musica")[0]!.currentTime).toBeGreaterThanOrEqual(1)
    expect(load).toHaveBeenCalledTimes(2)
})
it("volume da mesa, ajuste pessoal e redução por fala se multiplicam; volume zero continua tocando", async () => {
    engine.setPersonal({ ...personalDefaults, level: { ...personalDefaults.level, musica: 50 } })
    engine.apply(state({ musica: track("a"), ambiente: track("b") }))
    await settleAll()
    expect([gainOf("musica"), gainOf("ambiente")]).toEqual([0.25, 0.5])
    engine.apply(state({ musica: track("a", { volume: 80, revision: 2 }), ambiente: track("b", { volume: 0, revision: 2 }) }))
    await settleAll()
    expect([gainOf("musica"), gainOf("ambiente")]).toEqual([0.4, 0])
    expect(heard.channels.ambiente).toBe("tocando")
    engine.setDucked(true)
    expect(gains[0]!.gain.value).toBeLessThan(0.5)
    engine.setPersonal({ ...personalDefaults, duck: false })
    expect(gains[0]!.gain.value).toBe(1)
    engine.setPersonal({ ...personalDefaults, muted: { ...personalDefaults.muted, musica: true } })
    expect(gainOf("musica")).toBe(0)
})
it("falha num canal não afeta o outro e tentar novamente recupera", async () => {
    load.mockImplementation(async ({ id }) => {
        if (id === "a") throw new Error("404")
        return new Blob([id])
    })
    engine.apply(state({ musica: track("a"), ambiente: track("b") }))
    await settleAll()
    expect(heard.channels).toEqual({ musica: "falha", ambiente: "tocando" })
    engine.tick()
    await settleAll()
    expect(load).toHaveBeenCalledTimes(2)
    load.mockImplementation(async ({ id }) => new Blob([id]))
    engine.retry("musica")
    await settleAll()
    expect(heard.channels).toEqual({ musica: "tocando", ambiente: "tocando" })
})
it("arquivo que o navegador não decodifica vira falha", async () => {
    broken = true
    engine.apply(state({ musica: track("a") }))
    await settleAll()
    expect(heard.channels.musica).toBe("falha")
})
it("bloqueio do navegador pede ativação e o gesto retoma na posição da mesa", async () => {
    running = false
    engine.apply(state({ musica: track("a") }))
    await vi.advanceTimersByTimeAsync(600)
    expect(heard).toMatchObject({ blocked: true, channels: { musica: "bloqueado" } })
    running = true
    await vi.advanceTimersByTimeAsync(9000)
    engine.unlock()
    await settleAll()
    expect(heard).toMatchObject({ blocked: false, channels: { musica: "tocando" } })
    expect(on("musica")[0]!.currentTime).toBeGreaterThan(8)
})
it("elemento recusado pelo navegador também aparece como bloqueado", async () => {
    denied = true
    engine.apply(state({ musica: track("a") }))
    await settleAll()
    expect(heard.channels.musica).toBe("bloqueado")
    denied = false
    engine.unlock()
    await settleAll()
    expect(heard).toMatchObject({ blocked: false, channels: { musica: "tocando" } })
})
it("faixa sem repetição termina sozinha", async () => {
    engine.apply(state({ musica: track("a", { loop: false, durationMs: 1000 }) }))
    await settleAll()
    await vi.advanceTimersByTimeAsync(1000)
    engine.tick()
    await vi.advanceTimersByTimeAsync(400)
    expect(heard.channels.musica).toBe("parado")
    expect(on("musica")).toHaveLength(0)
})
it("trocar de faixa durante o download cancela o anterior", async () => {
    const signals: AbortSignal[] = []
    load.mockImplementation(({ id }, signal) => {
        signals.push(signal)
        return id === "a" ? new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))) : Promise.resolve(new Blob([id]))
    })
    engine.apply(state({ musica: track("a") }))
    await settleAll()
    expect(heard.channels.musica).toBe("carregando")
    engine.apply(state({ musica: track("b", { revision: 2 }) }))
    await settleAll()
    expect(signals[0]!.aborted).toBe(true)
    expect(heard.channels.musica).toBe("tocando")
})
it("efeito toca uma vez por ID e é descartado quando atrasa", async () => {
    const effect = { id: "e1", trackId: "x", at: Date.now() }
    await Promise.all([engine.effect(effect), engine.effect(effect)])
    expect(sources).toHaveLength(1)
    expect(sources[0]!.start).toHaveBeenCalledTimes(1)
    await engine.effect({ ...effect, id: "velho", at: Date.now() - 4000 })
    load.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(new Blob(["y"])), 3500)))
    const slow = engine.effect({ id: "lento", trackId: "y", at: Date.now() })
    await vi.advanceTimersByTimeAsync(4000)
    await slow
    expect(sources).toHaveLength(1)
})
it("a aba sem a vez se cala; sair da mesa libera tudo", async () => {
    engine.apply(state({ musica: track("a") }))
    await settleAll()
    engine.setActive(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(heard).toMatchObject({ elsewhere: true, channels: { musica: "parado" } })
    engine.setActive(true)
    await settleAll()
    expect(on("musica")).toHaveLength(1)
    const revoke = vi.spyOn(URL, "revokeObjectURL")
    engine.dispose()
    expect(on("musica")).toHaveLength(0)
    expect(revoke).toHaveBeenCalled()
    expect(contextClose).toHaveBeenCalledTimes(1)
})
describe("preferências e abas", () => {
    it("o ajuste pessoal volta por campanha e membro e ignora conteúdo inválido", () => {
        const key = personalKey("c", "m")
        savePersonal(key, { ...personalDefaults, duck: false })
        expect(readPersonal(key).duck).toBe(false)
        expect(readPersonal(personalKey("outra", "m"))).toEqual(personalDefaults)
        localStorage.setItem(key, "{}")
        expect(readPersonal(key)).toEqual(personalDefaults)
    })
    it("sem Web Locks, todas as abas tocam", () => {
        const changed = vi.fn()
        holdSoundTab("x", changed)
        expect(changed).toHaveBeenLastCalledWith(true)
    })
})

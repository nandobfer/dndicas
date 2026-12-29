/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { capture } from "@/features/livekit/client/capture"
import { useCallDevices } from "@/features/campaigns/hooks/useCallDevices"
import { Transmission } from "@/features/campaigns/call/transmission"
import type { Room, Track } from "livekit-client"
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})
it("descarta permissão tardia ao soltar M; troca entrada sem ativar microfone desligado", async () => {
    const raw = () => Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn(), getSettings: () => ({}) })
    const old = raw(),
        next = raw(),
        late = raw()
    const media = vi
        .fn()
        .mockResolvedValueOnce({ getTracks: () => [late] })
        .mockResolvedValueOnce({ getTracks: () => [old] })
        .mockResolvedValueOnce({ getTracks: () => [next] })
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: media } })
    let published = false
    const replaceTrack = vi.fn(),
        mute = vi.fn()
    const p = {
        getTrackPublication: () => (published ? { isEnabled: true, track: { mediaStreamTrack: old, replaceTrack }, mute } : undefined),
        publishTrack: vi.fn(() => {
            published = true
        }),
    }
    const mic = capture({ localParticipant: p } as unknown as Room, "microphone" as Track.Source, "audioinput", vi.fn())
    const start = mic.set(true)
    await Promise.resolve()
    await mic.set(false)
    await start
    expect(late.stop).toHaveBeenCalledOnce()
    expect(p.publishTrack).not.toHaveBeenCalled()
    await mic.select("a")
    expect(media).toHaveBeenCalledOnce()
    await mic.set(true)
    await mic.select("b")
    expect(media).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: "b" } } })
    expect(old.stop).toHaveBeenCalledOnce()
    expect(replaceTrack).toHaveBeenCalledOnce()
    await mic.set(false)
    expect(mute).toHaveBeenCalledOnce()
})
it("detecta remoção sem solicitar permissão e recupera saída padrão", async () => {
    const devices = Object.assign(new EventTarget(), { enumerateDevices: vi.fn(async () => []), getUserMedia: vi.fn() })
    vi.stubGlobal("navigator", { mediaDevices: devices })
    const call = { outputSelection: true, device: () => "old", disconnectInput: vi.fn(), select: vi.fn(), onLost: vi.fn() },
        warn = vi.fn()
    const v = renderHook(() => useCallDevices(call as unknown as Parameters<typeof useCallDevices>[0], warn, true, false))
    await waitFor(() => expect(call.select).toHaveBeenCalledWith("audiooutput", "default"))
    expect(call.disconnectInput).toHaveBeenCalledWith("audioinput")
    expect(warn).toHaveBeenCalled()
    expect(devices.getUserMedia).not.toHaveBeenCalled()
    v.unmount()
    devices.dispatchEvent(new Event("devicechange"))
    expect(devices.enumerateDevices).toHaveBeenCalledOnce()
})

const input = (deviceId: string, kind = "audioinput") => ({ deviceId, kind, label: deviceId })
function hardware(items: object[]) {
    const devices = Object.assign(new EventTarget(), { items, enumerateDevices: vi.fn(async () => devices.items) })
    vi.stubGlobal("navigator", { mediaDevices: devices })
    const used: Record<string, string> = { audioinput: "", audiooutput: "default" }
    let onLost: (kind: MediaDeviceKind) => void = () => {}
    const call = {
        outputSelection: true,
        device: (kind: string) => used[kind],
        select: vi.fn(async (kind: string, id: string) => void (used[kind] = id)),
        disconnectInput: vi.fn(async (kind: string) => void (used[kind] = "")),
        onLost: (listener: typeof onLost) => (onLost = listener),
    }
    const change = (next: object[]) => {
        devices.items = next
        devices.dispatchEvent(new Event("devicechange"))
    }
    return { call, used, change, lost: () => onLost("audioinput") }
}
it("remove e reconecta os aparelhos preferidos sem apagar a escolha, e mede uma recuperação por perda", async () => {
    const { audioReport } = await import("@/features/desktop/audio-diagnostics")
    const before = audioReport()
    const all = [input("fone"), input("mesa"), input("default", "audiooutput"), input("caixa", "audiooutput")]
    const { call, used, change } = hardware(all)
    const save = vi.fn(),
        preferred = { audioinput: "fone", audiooutput: "caixa" }
    const { result } = renderHook(() => useCallDevices(call as unknown as Parameters<typeof useCallDevices>[0], vi.fn(), false, false, preferred, save))
    await waitFor(() => expect(used).toEqual({ audioinput: "fone", audiooutput: "caixa" }))
    change([])
    change([])
    await waitFor(() => expect(used).toEqual({ audioinput: "", audiooutput: "default" }))
    change([input("mesa"), input("default", "audiooutput")])
    await waitFor(() => expect(audioReport().recovered - before.recovered).toBe(2))
    expect(result.current.away("audioinput")).toBe(true)
    change(all)
    await waitFor(() => expect(used).toEqual({ audioinput: "fone", audiooutput: "caixa" }))
    expect(audioReport().recovered - before.recovered).toBe(2)
    expect(save).not.toHaveBeenCalled()
})
it("não troca de microfone no meio da fala", async () => {
    const { call, used } = hardware([input("fone"), input("mesa")])
    used.audioinput = "mesa"
    const v = renderHook(({ mic }) => useCallDevices(call as unknown as Parameters<typeof useCallDevices>[0], vi.fn(), mic, false, { audioinput: "fone", audiooutput: "" }), { initialProps: { mic: true } })
    await waitFor(() => expect(v.result.current.devices).toHaveLength(2))
    expect(call.select).not.toHaveBeenCalled()
    v.rerender({ mic: false })
    await waitFor(() => expect(used.audioinput).toBe("fone"))
})
it("a captura perdida conta uma interrupção", async () => {
    const { audioReport } = await import("@/features/desktop/audio-diagnostics")
    const before = audioReport().interruptions
    const { call, lost } = hardware([])
    const warn = vi.fn()
    renderHook(() => useCallDevices(call as unknown as Parameters<typeof useCallDevices>[0], warn, true, false))
    lost()
    expect(audioReport().interruptions).toBe(before + 1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Microfone"))
})
it("silêncio de fora interrompe a captura, o próprio mudo não, e religar usa a mesma faixa", async () => {
    const raw = Object.assign(new EventTarget(), { readyState: "live", enabled: true, stop: vi.fn(), getSettings: () => ({ deviceId: "x" }) })
    const media = vi.fn(async () => ({ getTracks: () => [raw] }))
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: media } })
    let muted = false,
        published = false
    const interrupted = vi.fn()
    const pub = {
        get isMuted() {
            return muted
        },
        isEnabled: true,
        track: { mediaStreamTrack: raw },
        mute: vi.fn(async (): Promise<void> => {
            muted = true
            mic.muted()
        }),
        unmute: vi.fn(async () => void (muted = false)),
    }
    const p = { getTrackPublication: () => (published ? pub : undefined), publishTrack: vi.fn(async () => void (published = true)), unpublishTrack: vi.fn() }
    const mic = capture({ localParticipant: p } as unknown as Room, "microphone" as Track.Source, "audioinput", vi.fn(), interrupted)
    await mic.set(true)
    await mic.set(false)
    expect(interrupted).not.toHaveBeenCalled()
    await mic.set(true)
    expect(media).toHaveBeenCalledOnce()
    expect(p.unpublishTrack).not.toHaveBeenCalled()
    expect(raw.enabled).toBe(true)
    mic.muted()
    expect(interrupted).toHaveBeenCalledOnce()
    expect(raw.enabled).toBe(false)
})

/** Publicação que se comporta como a do SDK: a faixa que entra é religada conforme o mudo. */
function publisher() {
    const raw = (deviceId: string) => Object.assign(new EventTarget(), { readyState: "live", enabled: true, muted: false, stop: vi.fn(), getSettings: () => ({ deviceId }) })
    const tracks = [raw("a"), raw("b"), raw("c")]
    const media = vi.fn()
    for (const track of tracks) media.mockResolvedValueOnce({ getTracks: () => [track] })
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: media } })
    const gate = { wait: Promise.resolve() }
    const pub = {
        isMuted: false,
        isEnabled: true,
        track: undefined as undefined | { mediaStreamTrack: (typeof tracks)[0]; replaceTrack: (next: (typeof tracks)[0]) => Promise<void> },
        mute: vi.fn(async () => {
            pub.isMuted = true
            pub.track!.mediaStreamTrack.enabled = false
        }),
        unmute: vi.fn(async () => {
            pub.isMuted = false
            pub.track!.mediaStreamTrack.enabled = true
        }),
    }
    const replaceTrack = vi.fn(async (next: (typeof tracks)[0]) => {
        await gate.wait
        pub.track!.mediaStreamTrack = next
        next.enabled = !pub.isMuted
        // O SDK ainda retoma o envio antes de devolver a troca.
        enabled.push(next.enabled)
    })
    const enabled: boolean[] = []
    const p = {
        getTrackPublication: () => (pub.track ? pub : undefined),
        publishTrack: vi.fn(async (mediaStreamTrack: (typeof tracks)[0]) => void (pub.track = { mediaStreamTrack, replaceTrack })),
        unpublishTrack: vi.fn(),
    }
    const interrupted = vi.fn(),
        changed = vi.fn()
    const mic = capture({ localParticipant: p } as unknown as Room, "microphone" as Track.Source, "audioinput", vi.fn(), interrupted, changed)
    return { mic, tracks, pub, p, gate, replaceTrack, enabled, interrupted, changed }
}
it("soltar durante a troca de microfone não deixa o SDK abrir a entrada nova", async () => {
    const { mic, tracks, pub, p, gate, replaceTrack, enabled } = publisher()
    await mic.set(true)
    const swap = Promise.withResolvers<void>()
    gate.wait = swap.promise
    const change = mic.select("b")
    await vi.waitFor(() => expect(replaceTrack).toHaveBeenCalled())
    const release = mic.set(false)
    swap.resolve()
    await Promise.all([change, release])
    expect(enabled).toEqual([false])
    expect(tracks[1].enabled).toBe(false)
    await mic.set(true)
    expect(tracks[1].enabled).toBe(true)
    expect(pub.isMuted).toBe(false)
    expect(p.publishTrack).toHaveBeenCalledOnce()
    expect(p.unpublishTrack).not.toHaveBeenCalled()
})
it("duas trocas seguidas durante a fala terminam na última, com a fala no ar", async () => {
    const { mic, tracks, pub } = publisher()
    await mic.set(true)
    await Promise.all([mic.select("b"), mic.select("c")])
    expect(mic.device()).toBe(pub.track!.mediaStreamTrack.getSettings().deviceId)
    expect(pub.track!.mediaStreamTrack.enabled).toBe(true)
    expect(pub.isMuted).toBe(false)
    expect(tracks[0].stop).toHaveBeenCalled()
})
it("fonte calada pelo sistema encerra a fala e só volta com um pedido novo", async () => {
    const { mic, tracks, pub, interrupted, changed } = publisher()
    await mic.set(true)
    tracks[0].dispatchEvent(new Event("mute"))
    expect(interrupted).toHaveBeenCalledOnce()
    expect(changed).toHaveBeenCalledOnce()
    expect(tracks[0].enabled).toBe(false)
    await vi.waitFor(() => expect(pub.isMuted).toBe(true))
    tracks[0].dispatchEvent(new Event("unmute"))
    expect(changed).toHaveBeenCalledTimes(2)
    expect(tracks[0].enabled).toBe(false)
    expect(pub.unmute).not.toHaveBeenCalled()
    await mic.set(true)
    expect(tracks[0].enabled).toBe(true)
})
it.each([true, false])("falar com a fonte ainda calada é recusado, e a volta dela não abre o microfone (mudo já aplicado: %s)", async (settled) => {
    const { mic, tracks, pub, p, interrupted } = publisher()
    const [raw] = tracks
    // Como na chamada: a interrupção e a falha do pedido desarmam o atalho até soltar.
    const tx = new Transmission((on) => void mic.set(on).catch(() => tx.interrupt()))
    interrupted.mockImplementation(() => tx.interrupt())
    tx.configure(true, true)
    tx.press("global")
    await vi.waitFor(() => expect(p.publishTrack).toHaveBeenCalled())
    await mic.set(true)
    pub.unmute.mockClear()
    raw.muted = true
    raw.dispatchEvent(new Event("mute"))
    if (settled) await vi.waitFor(() => expect(pub.isMuted).toBe(true))
    tx.release("global")
    tx.press("global")
    await vi.waitFor(() => expect(tx.wanted).toBe(false))
    raw.muted = false
    raw.dispatchEvent(new Event("unmute"))
    await mic.set(false)
    expect(pub.unmute).not.toHaveBeenCalled()
    expect([raw.enabled, pub.isMuted, tx.wanted]).toEqual([false, true, false])
    tx.release("global")
    tx.press("global")
    await vi.waitFor(() => expect(raw.enabled).toBe(true))
    expect(pub.isMuted).toBe(false)
})
it.each(["publicação", "troca"])("falar com a fonte calada durante a %s é recusado, mesmo que ela volte antes de terminar", async (step) => {
    const { mic, tracks, pub, p, gate, replaceTrack, interrupted } = publisher()
    const requests: Promise<void>[] = []
    const tx = new Transmission((on) => {
        const request = mic.set(on)
        requests.push(request)
        void request.catch(() => tx.interrupt())
    })
    interrupted.mockImplementation(() => tx.interrupt())
    tx.configure(true, true)
    const pending = Promise.withResolvers<void>()
    const [first, second] = tracks
    const raw = step === "troca" ? second : first
    if (step === "publicação")
        p.publishTrack.mockImplementationOnce(async (mediaStreamTrack) => {
            await pending.promise
            pub.track = { mediaStreamTrack, replaceTrack }
        })
    tx.press("global")
    await vi.waitFor(() => expect(p.publishTrack).toHaveBeenCalled())
    if (step === "troca") {
        await mic.set(true)
        gate.wait = pending.promise
        requests.push(mic.select("b"))
        await vi.waitFor(() => expect(replaceTrack).toHaveBeenCalled())
    }
    pub.unmute.mockClear()
    raw.muted = true
    raw.dispatchEvent(new Event("mute"))
    tx.release("global")
    tx.press("global")
    const press = requests.at(-1)
    raw.muted = false
    raw.dispatchEvent(new Event("unmute"))
    pending.resolve()
    await expect(press).rejects.toThrow("Fonte sem áudio")
    await Promise.allSettled(requests)
    expect(pub.unmute).not.toHaveBeenCalled()
    expect([raw.enabled, pub.isMuted, tx.wanted]).toEqual([false, true, false])
    tx.release("global")
    tx.press("global")
    await vi.waitFor(() => expect(raw.enabled).toBe(true))
    expect(pub.isMuted).toBe(false)
})
it("depois de uma troca que falhou, a entrada anterior calada também recusa a fala na hora", async () => {
    const { mic, tracks, pub, replaceTrack } = publisher()
    await mic.set(true)
    replaceTrack.mockRejectedValueOnce(Error("sender"))
    await expect(mic.select("b")).rejects.toThrow("sender")
    pub.unmute.mockClear()
    const muting = Promise.withResolvers<void>()
    pub.mute.mockImplementationOnce(async () => {
        await muting.promise
        pub.isMuted = true
    })
    tracks[0].muted = true
    tracks[0].dispatchEvent(new Event("mute"))
    const press = mic.set(true)
    tracks[0].muted = false
    muting.resolve()
    await expect(press).rejects.toThrow()
    expect(pub.unmute).not.toHaveBeenCalled()
    expect(tracks[0].enabled).toBe(false)
})
it("entrada nova que já chega calada não é publicada nem derruba a que está falando", async () => {
    const { mic, tracks, pub, p, replaceTrack } = publisher()
    tracks[0].muted = tracks[2].muted = true
    await expect(mic.set(true)).rejects.toThrow()
    expect(tracks[0].stop).toHaveBeenCalledOnce()
    expect(p.publishTrack).not.toHaveBeenCalled()
    await mic.set(true)
    await expect(mic.select("c")).rejects.toThrow()
    expect(tracks[2].stop).toHaveBeenCalledOnce()
    expect(replaceTrack).not.toHaveBeenCalled()
    expect(mic.device()).toBe("b")
    expect([tracks[1].enabled, pub.isMuted]).toEqual([true, false])
})
it("mostra a saída preferida quando a troca automática termina depois da lista", async () => {
    const { call, used } = hardware([input("default", "audiooutput"), input("caixa", "audiooutput")])
    const routed = Promise.withResolvers<void>()
    call.select.mockImplementationOnce(async (kind, id) => {
        await routed.promise
        used[kind] = id
    })
    const preferred = { audioinput: "", audiooutput: "caixa" },
        warn = vi.fn()
    const { result } = renderHook(() => {
        const devices = useCallDevices(call as unknown as Parameters<typeof useCallDevices>[0], warn, false, false, preferred)
        return { devices: devices.devices, shown: devices.selected("audiooutput") }
    })
    await waitFor(() => expect(result.current.devices).toHaveLength(2))
    expect(result.current.shown).toBe("default")
    routed.resolve()
    await waitFor(() => expect(result.current.shown).toBe("caixa"))
})

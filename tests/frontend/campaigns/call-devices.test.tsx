/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { capture } from "@/features/livekit/client/capture"
import { useCallDevices } from "@/features/campaigns/hooks/useCallDevices"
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

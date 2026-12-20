/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"
import { capture } from "@/features/livekit/client/capture"
import { useCallDevices } from "@/features/campaigns/hooks/useCallDevices"
import type { Room, Track } from "livekit-client"
afterEach(() => vi.unstubAllGlobals())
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

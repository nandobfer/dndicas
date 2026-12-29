import { afterEach, expect, it, vi } from "vitest"
import type { Room, Track } from "livekit-client"
import { canShareScreen, screenShare } from "@/features/livekit/client/screen-share"

afterEach(() => vi.unstubAllGlobals())
function setup() {
    const track = () => Object.assign(new EventTarget(), { stop: vi.fn() })
    const raw = track()
    const pick = vi.fn(async () => ({ getVideoTracks: () => [raw] }))
    vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: pick } })
    let published: { mediaStreamTrack: unknown } | undefined
    const p = {
        getTrackPublication: () => published && { track: published },
        publishTrack: vi.fn(async (mediaStreamTrack: unknown) => void (published = { mediaStreamTrack })),
        unpublishTrack: vi.fn(async () => void (published = undefined)),
    }
    return { raw, pick, p, share: screenShare({ localParticipant: p } as unknown as Room, "screen_share" as Track.Source) }
}

it("sem captura no ambiente, não é oferecido", () => {
    vi.stubGlobal("navigator", { mediaDevices: {} })
    expect(canShareScreen()).toBe(false)
})
it("captura só a imagem e encerra quando o sistema interrompe", async () => {
    const { raw, pick, p, share } = setup()
    expect(canShareScreen()).toBe(true)
    await share.start()
    expect(pick).toHaveBeenCalledWith({ video: true, audio: false })
    expect(p.publishTrack).toHaveBeenCalledWith(raw, { source: "screen_share" })
    raw.dispatchEvent(new Event("ended"))
    await vi.waitFor(() => expect(p.unpublishTrack).toHaveBeenCalledOnce())
    expect(raw.stop).toHaveBeenCalled()
})
it("fechar o seletor é desistência; outra falha aparece", async () => {
    const { pick, p, share } = setup()
    pick.mockRejectedValueOnce({ name: "NotAllowedError" })
    await expect(share.start()).resolves.toBeUndefined()
    pick.mockRejectedValueOnce({ name: "NotReadableError" })
    await expect(share.start()).rejects.toMatchObject({ name: "NotReadableError" })
    expect(p.publishTrack).not.toHaveBeenCalled()
})
it("escolha feita depois de sair da chamada é descartada", async () => {
    const { raw, pick, p, share } = setup()
    const choice = Promise.withResolvers<{ getVideoTracks: () => (typeof raw)[] }>()
    pick.mockReturnValueOnce(choice.promise)
    const pending = share.start()
    await vi.waitFor(() => expect(pick).toHaveBeenCalled())
    await share.stop()
    choice.resolve({ getVideoTracks: () => [raw] })
    await pending
    expect(raw.stop).toHaveBeenCalledOnce()
    expect(p.publishTrack).not.toHaveBeenCalled()
})

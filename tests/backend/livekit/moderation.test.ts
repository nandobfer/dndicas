import { it, expect, vi } from "vitest"
import { muteMicrophone } from "@/features/livekit/server/moderation"
import type { Config } from "@/features/livekit/server/config"
it("ignora microfone já silenciado e recusa ausência ou publicação divergente", async () => {
    const mutePublishedTrack = vi.fn(),
        getParticipant = vi.fn(),
        verify = vi.fn()
    const c = { rooms: { getParticipant, mutePublishedTrack }, sdk: { TrackSource: { MICROPHONE: 2 } } } as unknown as Config
    const run = () => muteMicrophone(c, "room", "id", verify)
    getParticipant.mockResolvedValue({ identity: "id", tracks: [{ sid: "a", source: 2, muted: true }] })
    await run()
    expect(verify).toHaveBeenCalledOnce()
    getParticipant.mockResolvedValue({ identity: "id", tracks: [{ sid: "v", source: 1 }] })
    await expect(run()).rejects.toMatchObject({ status: 409 })
    expect(mutePublishedTrack).not.toHaveBeenCalled()
    getParticipant.mockResolvedValue({ identity: "id", tracks: [{ sid: "a", source: 2 }] })
    mutePublishedTrack.mockResolvedValue({ sid: "b", muted: true })
    await expect(run()).rejects.toMatchObject({ status: 409 })
    expect(mutePublishedTrack).toHaveBeenCalledExactlyOnceWith("room", "id", "a", true)
})

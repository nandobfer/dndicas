import { afterEach, expect, it, vi } from "vitest"
afterEach(() => vi.unstubAllEnvs())
import * as sdk from "livekit-server-sdk"
import { campaignRoom, issue } from "@/features/livekit/server/tokens"
import type { Config } from "@/features/livekit/server/config"
const c = { sdk, key: "preview", secret: "s".repeat(48), prefix: "preview:1:", serverUrl: "wss://example.org" } as Config
it.each([true, false])("bloqueia JWT sem liberação do proxy, diagnóstico=%s", async (diagnostic) => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", undefined)
    await expect(issue(c, c.prefix + "room", "opaque", Date.now() + 60000, diagnostic)).rejects.toThrow("Sinalização pública")
})
it("isola sala e versão e concede somente mídia com prazo curto", async () => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    const room = campaignRoom(c.prefix, "abc", 1)
    expect(new Set([room, campaignRoom(c.prefix, "abc", 2), campaignRoom("prod:", "abc", 1), campaignRoom(c.prefix, "b", 1)]).size).toBe(4)
    const g = await issue(c, room, "opaque", Date.now() + 240000)
    const claims = await new sdk.TokenVerifier(c.key, c.secret).verify(g.token)
    expect(claims.video).toEqual({
        room,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishSources: ["microphone", "camera", "screen_share"],
        canPublishData: false,
        canUpdateOwnMetadata: false,
    })
    expect(Date.parse(g.expiresAt) - Date.now()).toBeLessThanOrEqual(60000)
    await expect(issue(c, "prod:abc", "opaque", Date.now() + 10000)).rejects.toThrow()
    await expect(issue(c, room, "opaque", Date.now())).rejects.toThrow()
})
it("o ingresso de diagnóstico só publica microfone", async () => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    const { token } = await issue(c, c.prefix + "diagnostico", "opaque", Date.now() + 60000, true)
    const { video } = await new sdk.TokenVerifier(c.key, c.secret).verify(token)
    expect(video?.canPublishSources).toEqual(["microphone"])
})

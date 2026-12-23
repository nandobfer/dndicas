import { expect, it } from "vitest"
import { applyPlayback, initialPlayback, latestPlayback, playbackPosition, settlePlayback, type SyncedPlayback } from "@/features/campaigns/maps/playback"

const start = initialPlayback(10_000, 1000)
it("repete pela duração e retoma do ponto em que parou", () => {
    expect(playbackPosition(start, 24_500)).toBe(3500)
    const paused = applyPlayback(start, { action: "pause" }, 24_500)
    expect(paused).toMatchObject({ status: "pausado", positionMs: 3500, startedAt: null, revision: 1 })
    expect(playbackPosition(paused, 99_000)).toBe(3500)
    const resumed = applyPlayback(paused, { action: "play" }, 30_000)
    expect(playbackPosition(resumed, 31_000)).toBe(4500)
})
it("desligar a repetição no meio não encerra o vídeo na hora; no fim, reproduzir recomeça", () => {
    const once = applyPlayback(start, { action: "loop", loop: false }, 24_500)
    expect(settlePlayback(once, 24_600).status).toBe("tocando")
    const ended = settlePlayback(once, 40_000)
    expect(ended).toMatchObject({ status: "pausado", positionMs: 10_000 })
    expect(playbackPosition(applyPlayback(once, { action: "play" }, 40_000), 40_500)).toBe(500)
})
it("voltar ao início mantém pausado ou tocando", () => {
    expect(playbackPosition(applyPlayback(start, { action: "restart" }, 5000), 5200)).toBe(200)
    const paused = applyPlayback(start, { action: "pause" }, 5000)
    expect(applyPlayback(paused, { action: "restart" }, 6000)).toMatchObject({ status: "pausado", positionMs: 0 })
})
it("resposta atrasada não desfaz um comando mais novo; outra cena sempre vale", () => {
    const view = (revision: number, sceneId = "a"): SyncedPlayback => ({ ...start, revision, sceneId, mapVersionId: "m", now: 0, offset: 0 })
    expect(latestPlayback(view(3), view(2)).revision).toBe(3)
    expect(latestPlayback(view(3), view(0, "b")).sceneId).toBe("b")
})

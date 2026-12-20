/** @vitest-environment happy-dom */
import { EventEmitter } from "node:events"
import { it, expect, vi } from "vitest"
import { session, mediaError } from "@/features/livekit/client/session"
import { transport } from "@/features/livekit/client/diagnostic"
const mock = vi.hoisted(() => ({ setCameraEnabled: vi.fn(), disconnect: vi.fn(async () => {}), stop: vi.fn() }))
vi.mock("livekit-client", () => ({
    RoomEvent: new Proxy({}, { get: (_, k) => k }),
    ConnectionState: { Reconnecting: "reconnecting" },
    DisconnectReason: {},
    Track: { Source: { Microphone: "mic" } },
    Room: class extends EventEmitter {
        localParticipant = {
            identity: "me",
            getTrackPublications: () => [{ track: { stop: mock.stop } }],
            setCameraEnabled: mock.setCameraEnabled,
        }
        remoteParticipants = new Map([["a", { identity: "a", getTrackPublication: () => ({ track: "audio" }) }]])
        connect = vi.fn()
        disconnect = mock.disconnect
    },
}))
it("sincroniza participantes presentes e interrompe câmera obtida depois da saída", async () => {
    const ac = new AbortController(),
        update = vi.fn(),
        s = session(ac.signal, update, vi.fn())
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    expect(update.mock.calls[0][0].peers[1].audio).toBe("audio")
    const stop = vi.fn()
    mock.setCameraEnabled.mockResolvedValue({ track: { stop } })
    const pending = s.toggle("câmera")
    ac.abort()
    await pending
    expect(stop).toHaveBeenCalled()
    expect(mock.stop).toHaveBeenCalled()
    expect(mock.disconnect).toHaveBeenCalledTimes(1)
})
it.each([
    ["NotAllowedError", "negada"],
    ["NotFoundError", "encontrado"],
    ["NotReadableError", "ocupado"],
])("orienta sem expor detalhes de %s", (name, label) => {
    expect(mediaError({ name }, "microfone")).toContain(label)
})
it("só comprova TURN com mídia e par selecionado relay", () => {
    const stats = new Map<string, unknown>([
        ["transport", { type: "transport", selectedCandidatePairId: "p" }],
        ["p", { state: "succeeded", localCandidateId: "l" }],
        ["l", { candidateType: "relay", relayProtocol: "tls" }],
    ])
    expect(transport(stats, true)).toBeUndefined()
    stats.set("audio", { type: "inbound-rtp", bytesReceived: 1 })
    expect(transport(stats, true)).toBe("TURN/TLS")
    stats.set("l", { candidateType: "prflx", protocol: "udp" })
    expect(transport(stats, true)).toBeUndefined()
    expect(transport(stats, false)).toBe("ICE/UDP")
})

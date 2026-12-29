/** @vitest-environment happy-dom */
import { EventEmitter } from "node:events"
import { it, expect, vi } from "vitest"
import { session, mediaError } from "@/features/livekit/client/session"
import { transport } from "@/features/livekit/client/diagnostic"
const mock = vi.hoisted(() => ({
    room: vi.fn(),
    output: vi.fn(() => true),
    audio: class {
        setVolume = vi.fn()
    },
    switchActiveDevice: vi.fn(async () => true),
    subscribe: vi.fn(),
    disconnect: vi.fn(async () => {}),
    stop: vi.fn(),
}))
vi.mock("livekit-client", () => ({
    supportsAudioOutputSelection: mock.output,
    RemoteAudioTrack: mock.audio,
    RoomEvent: new Proxy({}, { get: (_, k) => k }),
    ConnectionState: { Reconnecting: "reconnecting", SignalReconnecting: "signalReconnecting" },
    DisconnectReason: {},
    Track: { Source: { Microphone: "mic", Camera: "camera", ScreenShare: "screen" } },
    Room: class extends EventEmitter {
        constructor(options: unknown) {
            super()
            mock.room(this, options)
        }
        switchActiveDevice = mock.switchActiveDevice
        localParticipant = {
            identity: "me",
            getTrackPublications: () => [{ track: { stop: mock.stop } }],
            getTrackPublication: vi.fn(),
        }
        remoteParticipants = new Map([
            [
                "a",
                {
                    identity: "a",
                    isSpeaking: true,
                    isCameraEnabled: true,
                    getTrackPublication: (kind: string) => (kind === "mic" ? { track: this.audio } : kind === "camera" ? this.video : undefined),
                },
            ],
        ])
        audio = new mock.audio()
        video = {
            track: "video",
            isDesired: true,
            setSubscribed: (v: boolean) => {
                this.video.isDesired = v
                mock.subscribe(v)
            },
        }
        connect = vi.fn()
        disconnect = mock.disconnect
    },
}))
it("sincroniza participantes presentes e interrompe câmera obtida depois da saída", async () => {
    const ac = new AbortController(),
        update = vi.fn(),
        s = session(ac.signal, update, vi.fn())
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    expect(update.mock.calls[0][0].peers[1].audio).toBeInstanceOf(mock.audio)
    const stop = vi.fn()
    await s.audioOnly(true)
    expect(mock.subscribe).toHaveBeenCalledWith(false)
    expect(update.mock.lastCall?.[0].peers[1]).toMatchObject({ audio: expect.any(mock.audio), video: undefined, speaking: true })
    await s.audioOnly(false)
    expect(mock.subscribe).toHaveBeenLastCalledWith(true)
    const media = Promise.withResolvers<unknown>()
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => media.promise } })
    const pending = s.toggleCamera()
    await Promise.resolve()
    ac.abort()
    media.resolve({ getTracks: () => [{ stop }] })
    await pending
    vi.unstubAllGlobals()
    expect(stop).toHaveBeenCalled()
    expect(mock.stop).toHaveBeenCalled()
    expect(mock.disconnect).toHaveBeenCalledTimes(1)
})
it("mantém somente áudio para novos participantes, reconcilia ao reconectar e conserva a sala quando outro sai", async () => {
    const ac = new AbortController(),
        update = vi.fn(),
        ended = vi.fn(),
        s = session(ac.signal, update, ended)
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    const room = mock.room.mock.lastCall![0]
    expect(mock.room.mock.lastCall![1].webAudioMix).toBe(false)
    await s.select("audiooutput", "headphones")
    expect(mock.switchActiveDevice).toHaveBeenCalledWith("audiooutput", "headphones")
    await s.audioOnly(true)
    const video = {
        isDesired: true,
        setSubscribed: vi.fn((v: boolean) => {
            video.isDesired = v
        }),
    }
    room.remoteParticipants.set("b", { identity: "b", isSpeaking: true, getTrackPublication: () => video })
    room.emit("TrackPublished")
    expect(video.setSubscribed).toHaveBeenCalledWith(false)
    expect(update.mock.lastCall![0].peers.filter((p: { speaking: boolean }) => p.speaking)).toHaveLength(2)
    room.state = "reconnecting"
    room.emit("Reconnecting")
    expect(update.mock.lastCall![0].reconnecting).toBe(true)
    room.state = "connected"
    room.emit("Reconnected")
    expect(update.mock.lastCall![0].reconnecting).toBe(false)
    room.remoteParticipants.delete("a")
    room.emit("ParticipantDisconnected")
    expect(ended).not.toHaveBeenCalled()
    await s.audioOnly(false)
    expect(video.setSubscribed).toHaveBeenLastCalledWith(true)
    ac.abort()
    expect(room.eventNames()).toHaveLength(0)
})
it("usa Web Audio e recusa saída que o SDK não consegue rotear", async ({ onTestFinished }) => {
    const close = vi.fn(async () => {})
    class TestAudioContext extends EventTarget {
        onstatechange: (() => void) | null = null
        state = "suspended"
        resume = vi.fn(async () => {})
        close = close
    }
    vi.stubGlobal("AudioContext", TestAudioContext)
    onTestFinished(() => {
        vi.unstubAllGlobals()
    })
    mock.output.mockReturnValueOnce(false)
    mock.switchActiveDevice.mockClear()
    const ac = new AbortController(),
        update = vi.fn(),
        s = session(ac.signal, update, vi.fn())
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    const context = mock.room.mock.lastCall![1].webAudioMix.audioContext
    expect(context).toBeInstanceOf(AudioContext)
    expect(update.mock.lastCall![0].peers[1].audioContext).toBe(context)
    const room = mock.room.mock.lastCall![0]
    room.canPlaybackAudio = true
    room.emit("AudioPlaybackStatusChanged")
    expect(update.mock.lastCall![0].blocked).toBe(true)
    room.startAudio = vi.fn(async () => {})
    const pending = s.listen()
    expect(context.resume).toHaveBeenCalledOnce()
    expect(room.startAudio).toHaveBeenCalledOnce()
    await pending
    expect(update.mock.lastCall![0].blocked).toBe(true)
    for (const state of ["running", "interrupted", "suspended", "running"]) {
        context.state = state
        context.onstatechange?.()
        expect(update.mock.lastCall![0].blocked).toBe(state !== "running")
    }
    room.canPlaybackAudio = false
    room.emit("AudioPlaybackStatusChanged")
    expect(update.mock.lastCall![0].blocked).toBe(true)
    expect(s.outputSelection).toBe(false)
    await expect(s.select("audiooutput", "headphones")).rejects.toThrow()
    expect(mock.switchActiveDevice).not.toHaveBeenCalled()
    ac.abort()
    expect(close).toHaveBeenCalledOnce()
    expect(context.onstatechange).toBeNull()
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
it("a queda fecha o microfone antes de o SDK republicar, e falar durante ela não abre nada", async () => {
    const media = vi.fn()
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: media } })
    const ac = new AbortController(),
        interrupted = vi.fn(),
        s = session(ac.signal, vi.fn(), vi.fn(), interrupted)
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    const room = mock.room.mock.lastCall![0]
    const raw = { enabled: true, readyState: "live" },
        pub = { track: { mediaStreamTrack: raw }, mute: vi.fn(async () => {}) }
    room.localParticipant.getTrackPublication = (source: string) => (source === "mic" ? pub : undefined)
    room.state = "signalReconnecting"
    room.emit("SignalReconnecting")
    expect(interrupted).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(pub.mute).toHaveBeenCalledOnce())
    await s.microphone(true)
    await s.share(true)
    expect(media).not.toHaveBeenCalled()
    ac.abort()
    vi.unstubAllGlobals()
})

it("Somente áudio fecha a porta da tela antes de a câmera terminar, e reabre ao voltar", async () => {
    const camera = Promise.withResolvers<unknown>(),
        display = vi.fn()
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(() => camera.promise), getDisplayMedia: display } })
    const ac = new AbortController(),
        s = session(ac.signal, vi.fn(), vi.fn())
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    const { localParticipant } = mock.room.mock.lastCall![0]
    localParticipant.publishTrack = vi.fn()
    const opening = s.toggleCamera()
    await vi.waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled())
    const choice = Promise.withResolvers<unknown>()
    display.mockReturnValueOnce(choice.promise)
    const early = s.share(true)
    await vi.waitFor(() => expect(display).toHaveBeenCalledOnce())
    const only = s.audioOnly(true)
    await s.share(true)
    await s.toggleCamera()
    const stop = vi.fn()
    choice.resolve({ getVideoTracks: () => [{ stop }] })
    await early
    camera.resolve({ getTracks: () => [{ stop }] })
    await Promise.all([opening, only])
    await s.share(true)
    expect(stop).toHaveBeenCalledTimes(2)
    expect(display).toHaveBeenCalledOnce()
    expect(localParticipant.publishTrack).not.toHaveBeenCalled()
    await s.audioOnly(false)
    display.mockRejectedValueOnce({ name: "NotAllowedError" })
    await s.share(true)
    expect(display).toHaveBeenCalledTimes(2)
    ac.abort()
    vi.unstubAllGlobals()
})
it("fonte calada pelo sistema não aparece como transmissão", async () => {
    const update = vi.fn(),
        ac = new AbortController(),
        s = session(ac.signal, update, vi.fn())
    await s.connect({ identity: "me", participants: [], token: "t", serverUrl: "wss://test", expiresAt: "", accessVersion: 1 })
    const room = mock.room.mock.lastCall![0]
    const raw = { muted: false }
    room.localParticipant.isMicrophoneEnabled = true
    room.localParticipant.getTrackPublication = (source: string) => (source === "mic" ? { track: { mediaStreamTrack: raw } } : undefined)
    room.emit("TrackUnmuted")
    expect(update.mock.lastCall![0].peers[0].mic).toBe(true)
    raw.muted = true
    room.emit("TrackUnmuted")
    expect(update.mock.lastCall![0].peers[0].mic).toBe(false)
    ac.abort()
})

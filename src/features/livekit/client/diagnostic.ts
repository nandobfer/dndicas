import { api, unwrapApi } from "@/lib/api"
import { isAxiosError } from "axios"
import type { ApiResponse } from "@/lib/types/api"
import type { Room } from "livekit-client"

async function post<T>(action: string, id?: string) {
    return unwrapApi((await api.post<ApiResponse<T>>("/integrations/livekit/diagnostic", { action, id }, { timeout: 65000 })).data)
}
export function transport(stats: RTCStatsReport, relay: boolean) {
    let candidate: string | undefined,
        received = false
    stats.forEach((row) => {
        if (row.type === "inbound-rtp" && row.bytesReceived > 0) received = true
        if (row.type === "transport" && row.selectedCandidatePairId) {
            const pair = stats.get(row.selectedCandidatePairId)
            const local = pair && stats.get(pair.localCandidateId)
            if (!local || pair.state !== "succeeded") return
            if (local.candidateType === "relay")
                candidate =
                    local.relayProtocol === "tls" || local.url?.startsWith("turns:")
                        ? "TURN/TLS"
                        : local.relayProtocol === "udp"
                          ? "TURN/UDP"
                          : "TURN (transporte não informado)"
            else if (!relay) candidate = local.protocol === "tcp" ? "ICE/TCP" : local.protocol === "udp" ? "ICE/UDP" : undefined
        }
    })
    return received ? candidate : undefined
}
export function verifyTone(audio: AudioBuffer, hz: number) {
    const data = audio.getChannelData(0)
    let x = 0,
        y = 0
    for (let i = 0; i < data.length; i++) {
        const t = (2 * Math.PI * hz * i) / audio.sampleRate
        x += data[i] * Math.cos(t)
        y += data[i] * Math.sin(t)
    }
    if (audio.duration < 1 || Math.hypot(x, y) / data.length < 0.005) throw Error("Tom ausente.")
}
async function measure(room: Room, relay: boolean, signal: AbortSignal) {
    for (let i = 0; i < 25; i++) {
        signal.throwIfAborted()
        const peer = [...room.remoteParticipants.values()][0]
        const track = peer && [...peer.audioTrackPublications.values()][0]?.track
        const report = await track?.getRTCStatsReport()
        const path = report && transport(report, relay)
        if (path) return path
        await new Promise((resolve) => setTimeout(resolve, 300))
    }
    throw Error("Mídia indisponível.")
}
export async function diagnose(mode: "media" | "relay" | "capture", signal: AbortSignal) {
    let message = "Não foi possível abrir o diagnóstico. Confira a integração e o navegador."
    let id: string | undefined
    const rooms: Room[] = []
    let audio: AudioContext | undefined
    const disconnect = () => {
        for (const room of rooms) void room.disconnect().catch(() => {})
        void audio?.close().catch(() => {})
    }
    signal.addEventListener("abort", disconnect, { once: true })
    try {
        audio = new AudioContext()
        await audio.resume()
        const { Room, Track } = await import("livekit-client")
        signal.throwIfAborted()
        const run = await post<{ id: string; grants: { token: string; serverUrl: string }[] }>("open")
        id = run.id
        const relay = mode === "relay"
        for (const [i, g] of run.grants.entries()) {
            signal.throwIfAborted()
            const room = new Room()
            rooms.push(room)
            message = relay
                ? "Relay indisponível. Confira o TURN e a rede."
                : "Falha na conexão pública. Confira o certificado, WSS e a rede."
            await room.connect(g.serverUrl, g.token, { rtcConfig: { iceTransportPolicy: relay ? "relay" : "all" } })
            signal.throwIfAborted()
            const source = audio.createOscillator(),
                dest = audio.createMediaStreamDestination()
            source.frequency.value = 440 * (i + 1)
            source.connect(dest)
            source.start()
            await room.localParticipant.publishTrack(dest.stream.getAudioTracks()[0], { source: Track.Source.Microphone })
        }
        message = relay ? "O tráfego por relay não foi confirmado." : "Não foi possível confirmar mídia nos dois sentidos."
        const paths = await Promise.all(rooms.map((r) => measure(r, relay, signal)))
        let result = `Áudio nos dois sentidos: ${paths.join(" e ")}.`
        signal.throwIfAborted()
        if (mode === "capture") {
            message = "Falha ao capturar ou validar as faixas. Confira o Egress, o storage e o suporte a Opus."
            const files = await post<string[]>("capture", id)
            id = undefined
            if (files.length !== 2) throw Error()
            for (const [i, file] of files.entries()) {
                const bytes = Uint8Array.from(atob(file), (ch) => ch.charCodeAt(0))
                const decoded = await audio.decodeAudioData(bytes.buffer.slice(0))
                verifyTone(decoded, 440 * (i + 1))
                result += ` Faixa ${i + 1}: ${bytes.length} bytes, ${decoded.duration.toFixed(1)} s.`
            }
            result += " Capturas encerradas e arquivos removidos."
        } else {
            await post("close", id)
            id = undefined
        }
        return result
    } catch (e) {
        if (isAxiosError(e)) {
            if (e.response?.status === 409) return "Teste em andamento ou expirado. Aguarde e tente novamente."
            if (e.response?.status === 403) return "Sem permissão para executar este diagnóstico."
            if (e.response?.data?.code === "CONFIG") return "Confira o ambiente, os endereços e as credenciais do LiveKit."
            if (e.response?.data?.code === "EGRESS") return "Confira o Egress e o storage. A limpeza pendente será repetida."
        }
        return message
    } finally {
        signal.removeEventListener("abort", disconnect)
        disconnect()
        if (id) void post("close", id).catch(() => {})
    }
}

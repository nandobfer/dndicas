import type { Config } from "./config"
import { DomainError } from "@/lib/api/route"
export function unavailable() {
    return new DomainError(409, "O microfone não está mais disponível. Atualize a chamada.")
}
function onMissing(error: unknown): never {
    if (error && typeof error === "object" && "code" in error && error.code === "not_found") throw unavailable()
    throw error
}
export async function muteMicrophone(c: Config, room: string, identity: string, recheck: () => Promise<void>) {
    const participant = await c.rooms.getParticipant(room, identity).catch(onMissing)
    const track = participant.tracks.find((t) => t.source === c.sdk.TrackSource.MICROPHONE)
    if (participant.identity !== identity || !track?.sid) throw unavailable()
    await recheck()
    if (track.muted) return
    // O SID observado limita a ação à publicação original mesmo durante uma troca de aba.
    const result = await c.rooms.mutePublishedTrack(room, identity, track.sid, true).catch(onMissing)
    if (result.sid !== track.sid || !result.muted) throw unavailable()
}

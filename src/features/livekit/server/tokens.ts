import { createHash } from "node:crypto"
import type { Config } from "./config"

export const opaque = (...fields: string[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 32)
export function campaignRoom(prefix: string, id: string, version: number) {
    return `${prefix}campaign:${opaque(prefix, id)}:${version}`
}
export async function issue(c: Config, room: string, identity: string, expires: number, diagnostic = false) {
    // O SDK inclui access_token na query WSS. A liberação é exclusiva do operador do proxy.
    if (process.env.LIVEKIT_SIGNAL_LOGS_SAFE !== "1") throw Error("Sinalização pública ainda não liberada.")
    const { AccessToken, TrackSource } = c.sdk
    const ttl = Math.min(60, Math.floor((expires - Date.now()) / 1000))
    if (ttl < 1 || !Number.isFinite(ttl) || !room.startsWith(c.prefix)) throw Error("Ingresso inválido.")
    const token = new AccessToken(c.key, c.secret, { identity, ttl })
    token.addGrant({
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
        canUpdateOwnMetadata: false,
        canPublishSources: diagnostic ? [TrackSource.MICROPHONE] : [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE],
    })
    return { token: await token.toJwt(), identity, expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), serverUrl: c.serverUrl }
}

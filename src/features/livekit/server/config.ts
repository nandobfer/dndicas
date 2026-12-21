import { deployment } from "@/lib/integrations/deployment"
import { getIntegration } from "@/lib/integrations/config"
import { createHash } from "node:crypto"

export function validateEndpoints(v: Record<string, unknown>, env = deployment("livekit")) {
    const internal = String(v.internalUrl).replace(/\/$/, "")
    const serverUrl = String(v.publicUrl).replace(/\/$/, "")
    if (
        v.namespace !== env.namespace ||
        serverUrl !== "wss://livekit.nandoburgos.dev" ||
        (internal !== "http://livekit:7880" && !(env.label === "Desenvolvimento" && internal === "http://127.0.0.1:3012"))
    )
        throw Error("Confira o ambiente e os endereços do LiveKit.")
    return { ...env, internal, serverUrl, prefix: `${env.namespace}:${env.instance}:` }
}
export async function config() {
    const { values: v } = await getIntegration("livekit")
    // Mesmo cálculo e ordem de campos de getIntegration antes da política de retenção.
    const { recordingRetentionDays: _days, ...connection } = v
    const version = createHash("sha1").update(JSON.stringify(connection)).digest("hex").slice(0, 12)
    const env = validateEndpoints(v)
    if (v.apiKey !== env.namespace || !v.apiSecret) throw Error("Configure as credenciais do LiveKit deste ambiente.")
    const sdk = await import("livekit-server-sdk")
    const rooms = new sdk.RoomServiceClient(env.internal, v.apiKey, v.apiSecret, { requestTimeout: 5 })
    return { ...env, version, rooms, sdk, key: v.apiKey, secret: v.apiSecret }
}
export type Config = Awaited<ReturnType<typeof config>>
export async function health() {
    const c = await config().catch(() => {
        throw Error("Confira o ambiente, os endereços e as credenciais do LiveKit.")
    })
    try {
        await c.rooms.listRooms([c.prefix + "health"])
    } catch (e) {
        throw Error(
            e instanceof Error &&
                (("status" in e && (e.status === 401 || e.status === 403)) || ("code" in e && e.code === "unauthenticated"))
                ? "Credenciais recusadas pelo LiveKit."
                : "Serviço interno LiveKit indisponível. Confira a rede e o endereço.",
        )
    }
    if (process.env.LIVEKIT_SIGNAL_LOGS_SAFE !== "1")
        throw Error("API interna autenticada. Verifique os logs do proxy antes de liberar a sinalização pública.")
    return `API interna autenticada (${c.label}). Teste a mídia no navegador.`
}

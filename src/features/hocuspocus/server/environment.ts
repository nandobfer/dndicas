import { deployment } from '@/lib/integrations/deployment'
import { DiagnosticError } from "../diagnostics"

export function environment(env: Record<string, string | undefined> = process.env) {
    return deployment('hocuspocus',env)
}

export function settings(fields: Record<string, unknown>, env = environment()) {
    const internal = String(fields.internalUrl).replace(/\/$/, "")
    if (!/^https?:\/\/(hocuspocus:1234|127\.0\.0\.1:3011)$/.test(internal)) throw Error("Confira o destino interno do Hocuspocus.")
    if (fields.namespace !== env.namespace) throw new DiagnosticError("NAMESPACE")
    let url: URL
    try {
        url = new URL(String(fields.publicUrl))
    } catch {
        throw Error("Confira o endereço público /ws.")
    }
    const local = env.label === "Desenvolvimento" && env.origin.startsWith("http:")
    if (
        url.href !== url.origin + "/ws" ||
        (url.protocol !== "wss:" && !(local && url.protocol === "ws:")) ||
        (!local && /^(?:localhost|hocuspocus\.?$|127\.|\[::1\])/.test(url.hostname))
    )
        throw Error("Confira o endereço público /ws.")
    return { ...env, internal, url: url.href }
}

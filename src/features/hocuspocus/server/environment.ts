import { createHash } from "node:crypto"
import { DiagnosticError } from "../diagnostics"

export function environment(env: Record<string, string | undefined> = process.env) {
    const preview = env.OPEX_PREVIEW === "1",
        project = env.COMPOSE_PROJECT_NAME || ""
    if ((env.OPEX_PREVIEW && !preview) || preview !== !!env.OPEX_PREVIEW_URL || (preview && !project))
        throw Error("Identidade da prévia inconsistente.")
    const production = !preview && env.NODE_ENV === "production"
    const label = preview ? "Prévia" : production ? "Produção" : "Desenvolvimento"
    const raw = (preview ? env.OPEX_PREVIEW_URL : env.NEXT_PUBLIC_APP_URL) || (!production && !preview ? "http://localhost:4005" : "")
    const origin = raw ? new URL(raw).origin : ""
    if (production && (project !== "dndicas" || origin !== "https://dndicas.com.br"))
        throw Error("Identidade de implantação não confirmada. Confira o projeto Compose e a origem pública.")
    if (preview && (!origin.startsWith("https://") || project === "dndicas")) throw Error("Origem de prévia inválida.")
    const instance = createHash("sha256")
        .update(JSON.stringify([label, project, origin]))
        .digest("hex")
        .slice(0, 24)
    return {
        label,
        origin,
        instance,
        namespace: production ? "dndicas" : "dndicaspreview",
        storage: production ? "hocuspocus" : `hocuspocus_${instance}`,
    }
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

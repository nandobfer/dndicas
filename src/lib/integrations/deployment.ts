import { createHash } from "node:crypto"

function identity(env: Record<string, string | undefined>) {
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
    if (preview && (!origin.startsWith("https://") || project === "dndicas" || origin === "https://dndicas.com.br"))
        throw Error("Origem de prévia inválida.")
    return { production, project, label, origin }
}

/** A telemetria fica desligada se a identidade do ambiente não puder ser confirmada. */
export function isProductionDeployment() {
    try {
        return identity(process.env).production
    } catch {
        return false
    }
}

export function deployment(service: "livekit" | "hocuspocus", env: Record<string, string | undefined> = process.env) {
    const { production, project, label, origin } = identity(env)
    const instance = createHash("sha256")
        .update(JSON.stringify([label, project, origin]))
        .digest("hex")
        .slice(0, 24)
    return {
        label,
        origin,
        instance,
        namespace: production ? "dndicas" : "dndicaspreview",
        storage: production ? service : `${service}_${instance}`,
    }
}

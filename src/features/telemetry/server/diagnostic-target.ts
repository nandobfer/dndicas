import { deployment } from "@/lib/integrations/deployment"
import { opaque, releaseOf } from "./diagnostic-deployment"
import { PRODUCTION_PATH } from "./production-diagnostics-contract"

type Env = Record<string, string | undefined>
type Address = { url: string; token: string; publication: string }
/** `publication`: a página só envia para a implantação que a serviu. */
export type EpicTarget = Address & { kind: "test" }
export type ProductionTarget = Address & { kind: "production"; commit: string }
export type DiagnosticTarget = EpicTarget | ProductionTarget
/** Por que a produção não tem para onde enviar. Só categorias: nenhum valor da configuração sai daqui. */
export type TargetProblem = "identity" | "absent" | "version" | "address" | "credential" | "release"

const TEST_PATH = "/api/v1/test-telemetry/batches"
function addressed(raw: string, path: string) {
    try {
        const { protocol, username, password, pathname, search, hash } = new URL(raw)
        return protocol === "https:" && !username && !password && !search && !hash && pathname.endsWith(path)
    } catch {
        return false
    }
}
function labelOf(env: Env) {
    try {
        return deployment("hocuspocus", env).label
    } catch {
        return null
    }
}

/** Destino desta publicação de teste (OPE-293). O marcador comum de prévia não basta. */
export function epicTarget(env: Env = process.env): EpicTarget | null {
    const { OPEX_TELEMETRY_URL: url, OPEX_TELEMETRY_TOKEN: token, OPEX_TELEMETRY_VERSION: version } = env,
        published = /^(mt_pub_[\w-]+)\.[\w-]+$/.exec(token ?? "")?.[1]
    if (labelOf(env) !== "Prévia" || version !== "1" || !url || !token || !published || !addressed(url, TEST_PATH)) return null
    return { kind: "test", url, token, publication: opaque(published) }
}

/** Destino da produção (OPE-294), ou o que falta para haver um. */
export function productionTarget(env: Env = process.env): ProductionTarget | TargetProblem {
    if (labelOf(env) !== "Produção") return "identity"
    const { OPEX_PRODUCTION_TELEMETRY_URL: url, OPEX_PRODUCTION_TELEMETRY_TOKEN: token, OPEX_PRODUCTION_TELEMETRY_VERSION: version } = env
    if (!url || !token || !version) return "absent"
    if (version !== "1") return "version"
    if (!addressed(url, PRODUCTION_PATH)) return "address"
    if (!/^mt_prd_[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/.test(token)) return "credential"
    const release = releaseOf(env)
    return release ? { kind: "production", url, token, ...release } : "release"
}

/** Um processo tem no máximo um destino: o do ambiente dele. */
export function diagnosticTarget(env: Env = process.env): DiagnosticTarget | null {
    const production = productionTarget(env)
    return typeof production === "object" ? production : epicTarget(env)
}

import { AsyncLocalStorage } from "node:async_hooks"

/**
 * Origem das mutações auditadas (DND-28). O MCP das campanhas roda cada ferramenta dentro de `withAuditOrigin`, e o
 * `recordAudit` acrescenta a origem em `depois` (`via: "mcp"` e o token mascarado), sem mudar a assinatura dos serviços.
 */
export interface AuditOrigin {
    via: "mcp"
    /** Token mascarado (`dndicas_mcp_…abcd`); nunca o valor inteiro. */
    token: string | null
}

const globalStore = globalThis as unknown as { __dndicasAuditOrigin?: AsyncLocalStorage<AuditOrigin> }
const store: AsyncLocalStorage<AuditOrigin> = (globalStore.__dndicasAuditOrigin ??= new AsyncLocalStorage())

export function withAuditOrigin<T>(origin: AuditOrigin, work: () => T): T {
    return store.run(origin, work)
}

/** Roda `work` sem origem (job em segundo plano enfileirado por uma chamada do MCP não é "via MCP"). */
export function withoutAuditOrigin<T>(work: () => T): T {
    return store.exit(work)
}

export function currentAuditOrigin(): AuditOrigin | null {
    return store.getStore() ?? null
}

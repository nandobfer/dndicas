/**
 * Cabeçalhos da página de consentimento `/conectar` (DND-82): ela não pode ser enquadrada em iframe (clickjacking),
 * nem por outra origem do mesmo site. Aplicados em `next.config.ts`. Módulo puro, sem imports do app.
 */
export const CONNECT_PAGE_SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
    { key: "X-Frame-Options", value: "DENY" },
]

/** Caminhos (relativos ao base path) que recebem esses cabeçalhos. */
export const CONNECT_PAGE_HEADER_SOURCES = ["/conectar", "/conectar/:path*"] as const

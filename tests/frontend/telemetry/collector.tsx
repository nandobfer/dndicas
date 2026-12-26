import type { ReactNode } from "react"
import { vi } from "vitest"
import { NextRequest } from "next/server"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { POST } from "@/app/api/telemetry/route"
import { AppTelemetry } from "@/features/telemetry/components/AppTelemetry"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { published } from "../../backend/telemetry/signals"

/** Entrega cada lote do navegador à rota real, no mesmo processo. O teste simula só a sessão. */
export function connectCollector() {
    telemetry.configure({ enabled: true, sampleRate: 1 })
    const send = vi.fn((url: string, init: RequestInit) => {
        const request = new NextRequest(`http://localhost${url}`, { method: "POST", body: init.body as string })
        // O navegador põe `Origin` e `Host` sozinho; o happy-dom não os aceita nem os acrescenta.
        const headers = new Map(Object.entries({ ...(init.headers as Record<string, string>), Origin: "http://localhost", Host: "localhost" }).map(([name, value]) => [name.toLowerCase(), value]))
        vi.spyOn(request.headers, "get").mockImplementation((name) => headers.get(name.toLowerCase()) ?? null)
        return POST(request, { params: Promise.resolve({}) })
    })
    vi.stubGlobal("fetch", send)
    return send
}

/** A pessoa deixa a aba: o navegador entrega o que estava na fila. */
export function leavePage() {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    state.mockRestore()
}

export const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
/** `children` vazio desmonta a tela e mantém o app, como numa navegação. */
export function Collected({ children, enabled = true }: { children?: ReactNode; enabled?: boolean }) {
    return (
        <QueryClientProvider client={client}>
            <AppTelemetry enabled={enabled} sampleRate={1}>
                {children}
            </AppTelemetry>
        </QueryClientProvider>
    )
}

const COUNT = "app_operation_duration_seconds_count"
/** O que o Prometheus lê de uma operação do navegador. */
export const collected = (operation: string, outcome: string) => published(COUNT, { operation, outcome })
/**
 * Várias operações numa leitura só, por `operação/desfecho`. Dentro de um `waitFor`, uma leitura completa por operação ocupa o
 * processo e atrasa a própria tela que se espera.
 */
export function collectedAll(operations: readonly string[], outcomes: readonly string[]) {
    const totals = Object.fromEntries(operations.flatMap((operation) => outcomes.map((outcome) => [`${operation}/${outcome}`, 0])))
    for (const row of telemetry.render().split("\n")) {
        if (!row.startsWith(`${COUNT}{`)) continue
        const key = `${/[{,]operation="([^"]*)"/.exec(row)?.[1]}/${/[{,]outcome="([^"]*)"/.exec(row)?.[1]}`
        if (key in totals) totals[key]! += Number(row.slice(row.lastIndexOf(" ") + 1))
    }
    return totals
}

/** @vitest-environment happy-dom */
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import type { IntegrationDefinition, IntegrationDetailDto } from "@nandobfer/integracoes"
import { FULL_CAPABILITIES } from "@nandobfer/integracoes"

/**
 * DND-79 (F9/F10): o editor REAL do Gemini (adaptador do app sobre o da biblioteca) com a chave do `.env` em uso. O card
 * "Chaves de API" mostra a chave do `.env` como principal (sem "Nenhuma chave de API" / "Não configurado"), e o aviso diz
 * o pré-requisito do cofre quando não dá para cadastrar uma chave nova.
 */

const server = vi.hoisted(() => ({
    status: { inUse: true, envName: "GOOGLE_API_KEY", canReplace: false },
    keys: [] as unknown[],
}))
const api = vi.hoisted(() => {
    const respond = async (url: string) => {
        if (url.includes("legacy-env-key")) return { data: { success: true, data: server.status } }
        if (url.includes("/providers/gemini/keys")) return { data: { success: true, data: server.keys } }
        return { data: { success: true, data: [] } }
    }
    return { get: vi.fn(respond), post: vi.fn(respond), put: vi.fn(respond), patch: vi.fn(respond), delete: vi.fn(respond) }
})
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), api }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { appClientAdapters } = await import("@/features/integrations/registry/client")
const { draftFrom, IntegrationsProvider } = await import("@nandobfer/integracoes/react")
const { getIntegrationDef, integrationsRegistry } = await import("@/lib/integrations/catalog")
const { legacyEnvKeyRow } = await import("@/lib/integrations/legacy-ai-keys")
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")

const def = getIntegrationDef("ai_gemini") as unknown as IntegrationDefinition
const detail: IntegrationDetailDto = {
    id: "ai_gemini",
    name: "Gemini",
    description: "",
    definition: def,
    publicValues: {},
    secrets: {},
    encryptionKeyConfigured: false,
    stored: false,
    health: { status: "ok", message: null, checkedAt: null } as never,
    swaggerUrl: null,
    explorerAuth: null,
}

function renderGeminiEditor() {
    const adapter = appClientAdapters().find((item) => item.id === "ai_gemini")!
    const Editor = adapter.editor!
    return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <IntegrationsProvider registry={integrationsRegistry} clients={appClientAdapters()} api={api as never} apiBasePath="/api">
                <Editor def={def} data={detail} draft={draftFrom(detail)} setDraft={vi.fn()} dirty={false} pending={false} onSave={vi.fn()} onUndo={vi.fn()} readOnly={false} capabilities={FULL_CAPABILITIES} />
            </IntegrationsProvider>
        </QueryClientProvider>,
    )
}

describe("editor do Gemini com a chave do .env em uso", () => {
    beforeEach(() => {
        // Como o servidor responde (`ai-handlers.ts`): a lista do chaveiro traz a chave do .env como principal.
        server.keys = [legacyEnvKeyRow("GOOGLE_API_KEY")]
        server.status = { inUse: true, envName: "GOOGLE_API_KEY", canReplace: false }
    })

    it("o chaveiro mostra a chave do .env em uso, sem 'Nenhuma chave de API' nem 'Não configurado'", async () => {
        renderGeminiEditor()
        expect(await screen.findByText(/Chave do \.env \(GOOGLE_API_KEY\)/)).toBeInTheDocument()
        expect(screen.queryByText("Nenhuma chave de API")).toBeNull()
        expect(screen.queryByText(/fica "Não configurado"/)).toBeNull()
        const notice = await screen.findByTestId("legacy-env-key-notice")
        expect(within(notice).getByText(/somente leitura/)).toBeInTheDocument()
    })

    it("sem cofre, o aviso diz o pré-requisito e não manda cadastrar", async () => {
        renderGeminiEditor()
        const notice = await screen.findByTestId("legacy-env-key-notice")
        expect(notice).toHaveTextContent("INTEGRATIONS_ENCRYPTION_KEY")
        expect(notice).not.toHaveTextContent("Cadastre uma chave abaixo")
    })

    it("com cofre, o aviso orienta o cadastro para substituir a chave", async () => {
        server.status = { inUse: true, envName: "GOOGLE_API_KEY", canReplace: true }
        renderGeminiEditor()
        const notice = await screen.findByTestId("legacy-env-key-notice")
        expect(notice).toHaveTextContent("Cadastre uma chave abaixo para substituí-la")
        expect(notice).not.toHaveTextContent("INTEGRATIONS_ENCRYPTION_KEY")
    })
})

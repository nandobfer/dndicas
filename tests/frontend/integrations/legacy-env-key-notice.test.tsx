/** @vitest-environment happy-dom */
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const state = vi.hoisted(() => ({ status: { inUse: true, envName: "GOOGLE_API_KEY" } as { inUse: boolean; envName: string | null }, get: vi.fn() }))
vi.mock("@/lib/api", () => ({
    api: { get: state.get },
    unwrapApi: (payload: { data: unknown }) => payload.data,
}))

import { LegacyEnvKeyNotice, withLegacyEnvKeyNotice } from "@/features/integrations/components/LegacyEnvKeyNotice"

const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>)

/** Gemini com a chave do .env (DND-79, F9): o editor avisa que a chave em uso é do servidor e somente leitura. */
describe("LegacyEnvKeyNotice", () => {
    beforeEach(() => {
        state.get.mockReset().mockImplementation(async () => ({ data: { success: true, data: state.status } }))
    })

    it("com a chave do .env em uso, mostra o aviso com o nome da variável (sem o valor)", async () => {
        wrap(<LegacyEnvKeyNotice integrationId="ai_gemini" />)
        const notice = await screen.findByTestId("legacy-env-key-notice")
        expect(notice).toHaveTextContent("GOOGLE_API_KEY")
        expect(notice).toHaveTextContent("somente leitura")
        expect(state.get).toHaveBeenCalledWith("/integrations/ai_gemini/legacy-env-key")
    })

    it("sem a chave do .env em uso, não mostra nada", async () => {
        state.status = { inUse: false, envName: "GOOGLE_API_KEY" }
        wrap(<LegacyEnvKeyNotice integrationId="ai_gemini" />)
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(screen.queryByTestId("legacy-env-key-notice")).toBeNull()
        state.status = { inUse: true, envName: "GOOGLE_API_KEY" }
    })

    it("o editor do provedor ganha o aviso acima do formulário", async () => {
        const Editor = withLegacyEnvKeyNotice("ai_gemini", () => <div>formulário do Gemini</div>)
        wrap(<Editor {...({} as React.ComponentProps<typeof Editor>)} />)
        expect(screen.getByText("formulário do Gemini")).toBeInTheDocument()
        expect(await screen.findByTestId("legacy-env-key-notice")).toBeInTheDocument()
    })
})

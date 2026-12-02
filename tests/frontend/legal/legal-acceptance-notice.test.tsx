/** @vitest-environment happy-dom */
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const state = vi.hoisted(() => ({ signedIn: true, me: null as unknown, post: vi.fn() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: state.signedIn }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/api", () => ({
    api: {
        get: vi.fn(async () => ({ data: { success: true, data: state.me } })),
        post: state.post,
    },
    unwrapApi: (payload: { data: unknown }) => payload.data,
    apiErrorMessage: (_error: unknown, fallback: string) => fallback,
}))

import { LEGAL_NOTICE_HEIGHT_VAR, LegalAcceptanceNotice } from "@/features/legal/components/LegalAcceptanceNotice"

const vigente = { versao: 2, publicadoEm: "2026-11-01T00:00:00Z", publicadoPor: "u", publicadoPorNome: null, notas: "", termosDeUso: "T", politicaPrivacidade: "P" }

function renderNotice() {
    return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <LegalAcceptanceNotice />
        </QueryClientProvider>,
    )
}

describe("aviso de termos pendentes para quem já tem conta (DND-79, D5)", () => {
    beforeEach(() => {
        state.signedIn = true
        state.post.mockReset().mockResolvedValue({ data: { success: true, data: { versao: 2, aceitoEm: "2026-12-01T00:00:00Z" } } })
    })

    it("com aceite pendente, mostra o aviso com os links e registra o aceite da versão vigente", async () => {
        state.me = { vigente, versaoAceita: 1, aceitoEm: null, aceiteNecessario: true }
        renderNotice()
        expect(await screen.findByTestId("legal-acceptance-notice")).toHaveTextContent("Os termos foram atualizados")
        expect(screen.getByRole("link", { name: "termos de uso" })).toHaveAttribute("href", "/termos")
        expect(screen.getByRole("link", { name: "política de privacidade" })).toHaveAttribute("href", "/privacidade")
        fireEvent.click(screen.getByRole("button", { name: "Ler e aceitar" }))
        await waitFor(() => expect(state.post).toHaveBeenCalledWith("/legal/me", { versao: 2 }))
    })

    it("não bloqueia: 'Agora não' esconde o aviso", async () => {
        state.me = { vigente, versaoAceita: null, aceitoEm: null, aceiteNecessario: true }
        renderNotice()
        expect(await screen.findByText(/Há termos publicados/)).toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Agora não" }))
        await waitFor(() => expect(screen.queryByTestId("legal-acceptance-notice")).toBeNull())
    })

    it("publica a própria altura para as telas de altura fixa descontarem e a retira ao sumir", async () => {
        const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 68 } as DOMRect)
        state.me = { vigente, versaoAceita: null, aceitoEm: null, aceiteNecessario: true }
        renderNotice()
        await screen.findByTestId("legal-acceptance-notice")
        expect(document.documentElement.style.getPropertyValue(LEGAL_NOTICE_HEIGHT_VAR)).toBe("68px")
        fireEvent.click(screen.getByRole("button", { name: "Agora não" }))
        await waitFor(() => expect(document.documentElement.style.getPropertyValue(LEGAL_NOTICE_HEIGHT_VAR)).toBe(""))
        rect.mockRestore()
    })

    it("sem aceite pendente ou sem versão publicada, não mostra nada", async () => {
        state.me = { vigente: null, versaoAceita: null, aceitoEm: null, aceiteNecessario: false }
        renderNotice()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(screen.queryByTestId("legal-acceptance-notice")).toBeNull()
    })

    it("visitante não consulta nem vê o aviso", async () => {
        state.signedIn = false
        state.me = { vigente, versaoAceita: null, aceitoEm: null, aceiteNecessario: true }
        renderNotice()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(screen.queryByTestId("legal-acceptance-notice")).toBeNull()
    })
})

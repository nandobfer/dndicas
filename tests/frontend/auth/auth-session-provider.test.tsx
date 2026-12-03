/** @vitest-environment happy-dom */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen } from "@testing-library/react"

const session = vi.hoisted(() => ({ status: "authenticated" as "authenticated" | "unauthenticated" | "loading", props: null as Record<string, unknown> | null }))
vi.mock("next-auth/react", () => ({
    SessionProvider: (props: Record<string, unknown> & { children: React.ReactNode }) => {
        session.props = props
        return <>{props.children}</>
    },
    useSession: () => ({ status: session.status, data: null }),
}))
vi.mock("@/features/perfix/components/PerfixProvider", () => ({ PerfixProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

import { AuthSessionProvider } from "@/features/auth/auth-session-provider"
import { SESSION_REFETCH_INTERVAL_SECONDS } from "@/features/auth/session-refresh"

/** A tela aberta revalida a sessão pelo endpoint que devolve o cookie renovado, mesmo depois de uma falha de rede (DND-79). */
describe("AuthSessionProvider — renovação periódica da sessão", () => {
    const fetchMock = vi.fn()
    const interval = SESSION_REFETCH_INTERVAL_SECONDS * 1000

    beforeEach(() => {
        vi.useFakeTimers()
        session.status = "authenticated"
        fetchMock.mockReset()
        vi.stubGlobal("fetch", fetchMock)
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    const renderProvider = () =>
        render(
            <AuthSessionProvider>
                <span>conteúdo</span>
            </AuthSessionProvider>,
        )

    it("consulta /api/auth/session a cada intervalo e não usa o polling do next-auth", async () => {
        fetchMock.mockResolvedValue(new Response("{}", { status: 200 }))
        renderProvider()
        expect(screen.getByText("conteúdo")).toBeInTheDocument()
        expect(session.props?.refetchInterval).toBeUndefined()
        await act(async () => vi.advanceTimersByTimeAsync(interval))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0]![0]).toBe("/api/auth/session")
        await act(async () => vi.advanceTimersByTimeAsync(interval))
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it("uma falha de rede não interrompe a renovação: a consulta seguinte acontece e renova", async () => {
        fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(new Response("{}", { status: 200 }))
        renderProvider()
        await act(async () => vi.advanceTimersByTimeAsync(interval))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await act(async () => vi.advanceTimersByTimeAsync(interval))
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await expect(fetchMock.mock.results[1]!.value).resolves.toHaveProperty("ok", true)
    })

    it("ao voltar a ficar online, consulta na hora", async () => {
        fetchMock.mockResolvedValue(new Response("{}", { status: 200 }))
        renderProvider()
        await act(async () => {
            window.dispatchEvent(new Event("online"))
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it("sem sessão, não consulta", async () => {
        session.status = "unauthenticated"
        renderProvider()
        await act(async () => vi.advanceTimersByTimeAsync(interval * 2))
        expect(fetchMock).not.toHaveBeenCalled()
    })
})

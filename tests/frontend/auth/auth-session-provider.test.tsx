/** @vitest-environment happy-dom */
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

const captured = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }))
vi.mock("next-auth/react", () => ({
    SessionProvider: (props: Record<string, unknown> & { children: React.ReactNode }) => {
        captured.props = props
        return <>{props.children}</>
    },
}))
vi.mock("@/features/perfix/components/PerfixProvider", () => ({ PerfixProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

import { AuthSessionProvider } from "@/features/auth/auth-session-provider"
import { SESSION_REFETCH_INTERVAL_SECONDS } from "@/features/auth/session-refresh"

/** A tela aberta revalida a sessão pelo endpoint que devolve o cookie renovado (DND-79, F7). */
describe("AuthSessionProvider", () => {
    it("revalida a sessão periodicamente por /api/auth/session", () => {
        render(
            <AuthSessionProvider>
                <span>conteúdo</span>
            </AuthSessionProvider>,
        )
        expect(screen.getByText("conteúdo")).toBeInTheDocument()
        expect(captured.props?.refetchInterval).toBe(SESSION_REFETCH_INTERVAL_SECONDS)
        expect(SESSION_REFETCH_INTERVAL_SECONDS).toBeGreaterThan(0)
        expect(SESSION_REFETCH_INTERVAL_SECONDS).toBeLessThan(86_400)
    })
})

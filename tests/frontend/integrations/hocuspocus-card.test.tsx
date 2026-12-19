/** @vitest-environment happy-dom */
import { render, screen, fireEvent } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { HocuspocusCard } from "@/features/hocuspocus/Card"
import { messages } from "@/features/hocuspocus/diagnostics"

const state = vi.hoisted(() => ({ post: vi.fn(), auth: false }))
vi.mock("@/lib/api", () => ({ api: { post: state.post, get: async () => ({ data: { data: "Prévia" } }) } }))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        constructor(options: { onClose(): void; onAuthenticationFailed(data: { reason: string }): void }) {
            queueMicrotask(() => (state.auth ? options.onAuthenticationFailed({ reason: "denied" }) : options.onClose()))
        }
        destroy() {}
    },
}))
it.each([
    [false, "ORIGIN", "ORIGIN"],
    [false, "PROXY", "PROXY"],
    [false, "PUBLIC", "PUBLIC"],
    [true, "ORIGIN", "ORIGIN"],
    [true, "PUBLIC", "AUTH"],
] as const)("diagnóstico do card: autenticação=%s, sonda=%s", async (auth, code, expected) => {
    state.auth = auth
    state.post.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce({ isAxiosError: true, response: { data: { code } } })
    render(<HocuspocusCard />)
    fireEvent.click(screen.getByRole("button", { name: "Testar conexão pública" }))
    expect(await screen.findByText(messages[expected])).toBeTruthy()
    expect(state.post).toHaveBeenLastCalledWith("/integrations/hocuspocus/diagnostic", { probe: true })
})

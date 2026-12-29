/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { DesktopAuthorize } from "@/features/desktop/components/DesktopAuthorize"

const login = { reference: "r".repeat(32), code: "ABC-234" }
const identity = { name: "Ana", email: "ana@example.com", image: null, confirmation: "assinada" }
const props = { login, identity, simulated: false, failure: null }
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

it("mostra a conta e o código e só autoriza com a confirmação", async () => {
    const fetcher = vi.fn(async (_path: string, _init?: RequestInit) => Response.json({ success: true, data: {} }))
    vi.stubGlobal("fetch", fetcher)
    render(<DesktopAuthorize {...props} />)
    expect(screen.getByText("ABC-234")).toBeTruthy()
    expect(screen.getByText("ana@example.com")).toBeTruthy()
    expect(fetcher).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "O código é igual, entrar" }))
    expect(await screen.findByText("Login autorizado")).toBeTruthy()
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({ reference: login.reference, decision: "approve", confirmation: "assinada" })
})

it("sem conta escolhida, começa o Google marcado como do desktop e pedindo a conta", async () => {
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => undefined)
    const fetcher = vi.fn(async (path: string, _init?: RequestInit) => Response.json(path.endsWith("csrf") ? { csrfToken: "t" } : { url: "https://accounts.google.com/x" }))
    vi.stubGlobal("fetch", fetcher)
    render(<DesktopAuthorize {...props} identity={null} />)
    expect(screen.queryByRole("button", { name: /entrar$/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Escolher conta do Google" }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/x"))
    const [path, init] = fetcher.mock.calls[1]!
    expect(path).toBe("/api/auth/signin/google?prompt=select_account")
    expect(init!.headers).toMatchObject({ "x-dndicas-desktop": "1" })
    expect((init!.body as URLSearchParams).get("callbackUrl")).toBe(`/desktop/auth?pedido=${login.reference}`)
})

it("pedido vencido e identidade simulada não oferecem confirmação", () => {
    const { rerender } = render(<DesktopAuthorize {...props} login={null} />)
    expect(screen.getByText("Este pedido não vale mais")).toBeTruthy()
    rerender(<DesktopAuthorize {...props} simulated />)
    expect(screen.getByText("Encerre o Visualizar como")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
})

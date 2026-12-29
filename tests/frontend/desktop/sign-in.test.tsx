/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { installDesktop, removeDesktop } from "./fake-desktop"

const auth = vi.hoisted(() => ({ signIn: vi.fn(), getProviders: vi.fn() }))
vi.mock("next-auth/react", async (original) => ({ ...(await original<object>()), ...auth }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams({ callbackUrl: "/campanhas/c1?mesa=1" }) }))
vi.mock("@/components/ui/glass-image-uploader", () => ({ GlassImageUploader: () => null }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({}) }))
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }

const reference = "r".repeat(32)
let status: () => Response | Promise<Response>
let replaced: ReturnType<typeof vi.fn>
const fetcher = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path.endsWith("/start")) return Response.json({ success: true, data: { reference, code: "ABC-234", expiresAt: new Date(Date.now() + 600_000).toISOString() } })
    if (path.endsWith("/status")) return status()
    return Response.json({ success: true, data: { cancelled: true } })
})
const answer = (value: string) => () => Response.json({ success: true, data: { status: value } })
const bodies = (end: string) => fetcher.mock.calls.filter(([path]) => path.endsWith(end)).map(([, init]) => JSON.parse(String(init?.body)) as Record<string, string>)

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 })
    status = answer("pending")
    vi.stubGlobal("fetch", fetcher)
    auth.getProviders.mockResolvedValue({ credentials: {}, google: {} })
    auth.signIn.mockResolvedValue({ ok: true, url: null })
    replaced = vi.fn()
    vi.spyOn(window.location, "replace").mockImplementation(replaced as never)
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    removeDesktop()
})

async function open(answers?: Parameters<typeof installDesktop>[0]) {
    const desktop = installDesktop(answers)
    const { SignIn } = await import("@/features/auth/auth-components")
    await (await import("@/features/desktop/runtime")).connectDesktop()
    return { ...desktop, view: render(<SignIn />) }
}
const start = async () => fireEvent.click(await screen.findByRole("button", { name: "Entrar com Google" }))

it("entra pelo navegador e volta ao destino, sem a prova passar pelo aplicativo", async () => {
    const { invoke, signals } = await open()
    await start()
    expect(await screen.findByText("ABC-234")).toBeTruthy()
    expect(invoke).toHaveBeenCalledWith("desktop_external_auth", { reference }, undefined)
    status = answer("approved")
    await waitFor(() => expect(replaced).toHaveBeenCalledWith("/campanhas/c1?mesa=1"))
    const [{ proof }] = bodies("/status")
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith("desktop", { reference, proof, redirect: false })
    expect(JSON.stringify(invoke.mock.calls)).not.toContain(proof)
    expect(fetcher.mock.calls.map(([path]) => path).join()).not.toContain(proof)
    expect(bodies("/start")[0]).not.toHaveProperty("proof")
    await waitFor(() => expect(signals()).toEqual(["auth-started", "auth-completed"]))
})

it("cancelar encerra a tentativa e a resposta que chega depois não cria sessão", async () => {
    const late = Promise.withResolvers<Response>()
    status = () => late.promise
    const { signals } = await open()
    await start()
    await screen.findByText("ABC-234")
    await waitFor(() => expect(bodies("/status")).toHaveLength(1))
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    late.resolve(answer("approved")())
    expect(await screen.findByRole("button", { name: "Entrar com Google" })).toBeEnabled()
    await waitFor(() => expect(bodies("/cancel")).toHaveLength(1))
    expect(auth.signIn).not.toHaveBeenCalled()
    await waitFor(() => expect(signals()).toEqual(["auth-started", "auth-cancelled"]))
})

it("recusa no navegador é avisada e permite tentar de novo com outra prova", async () => {
    await open()
    status = answer("denied")
    await start()
    expect(await screen.findByText("O login foi recusado no navegador.")).toBeTruthy()
    status = answer("approved")
    await start()
    await waitFor(() => expect(replaced).toHaveBeenCalled())
    const [first, second] = bodies("/start")
    expect(first!.challenge).not.toBe(second!.challenge)
})

it("rede instável durante a espera não derruba a tentativa", async () => {
    await open()
    let turn = 0
    status = () => (turn++ ? answer("approved")() : Promise.reject(new TypeError("offline")))
    await start()
    await waitFor(() => expect(replaced).toHaveBeenCalled())
    expect(turn).toBe(2)
})

it("instalação incompatível mantém e-mail e senha e explica o Google", async () => {
    const { view } = await open({ desktop_info: () => ({ contract: 9 }) })
    expect(await screen.findByText(/atualize o Dndicas Desktop/)).toBeTruthy()
    fireEvent.submit(view.container.querySelector("form")!)
    await waitFor(() => expect(replaced).toHaveBeenCalledWith("/campanhas/c1?mesa=1"))
    expect(auth.signIn).toHaveBeenCalledWith("credentials", expect.objectContaining({ redirect: false }))
})

const passwordButton = () => screen.getByRole("button", { name: /^(Entrar|Entrando\.\.\.)$/ })
const submit = (view: ReturnType<typeof render>) => fireEvent.submit(view.container.querySelector("form")!)

it("com o Google aberto, a senha só volta depois de cancelar", async () => {
    const { view } = await open()
    await start()
    await screen.findByText("ABC-234")
    expect(passwordButton()).toBeDisabled()
    submit(view)
    expect(auth.signIn).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(passwordButton()).toBeEnabled())
    submit(view)
    await waitFor(() => expect(replaced).toHaveBeenCalled())
    expect(auth.signIn.mock.calls.map(([provider]) => provider)).toEqual(["credentials"])
})

it("durante a troca do Google, nem remontar a tela libera a senha", async () => {
    const exchange = Promise.withResolvers<object>()
    auth.signIn.mockReturnValueOnce(exchange.promise)
    const { view } = await open()
    status = answer("approved")
    await start()
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledOnce())
    submit(view)
    view.unmount()
    const { SignIn } = await import("@/features/auth/auth-components")
    const again = render(<SignIn />)
    expect(passwordButton()).toBeDisabled()
    submit(again)
    expect(auth.signIn).toHaveBeenCalledOnce()
    exchange.resolve({ error: "CredentialsSignin" })
    await waitFor(() => expect(passwordButton()).toBeEnabled())
})

it("com a senha em validação, o Google não começa; a falha libera os dois", async () => {
    const check = Promise.withResolvers<object>()
    auth.signIn.mockReturnValueOnce(check.promise)
    const { view } = await open()
    const google = await screen.findByRole("button", { name: "Entrar com Google" })
    submit(view)
    await waitFor(() => expect(google).toBeDisabled())
    fireEvent.click(google)
    expect(bodies("/start")).toHaveLength(0)
    check.resolve({ error: "CredentialsSignin" })
    expect(await screen.findByText(/senha inválidos/)).toBeTruthy()
    expect(google).toBeEnabled()
    expect(passwordButton()).toBeEnabled()
})

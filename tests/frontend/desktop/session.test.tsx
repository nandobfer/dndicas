/** @vitest-environment happy-dom */
import { render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { installDesktop, removeDesktop } from "./fake-desktop"

let replaced: ReturnType<typeof vi.fn>
beforeEach(() => {
    vi.resetModules()
    installDesktop()
    replaced = vi.fn()
    vi.spyOn(window.location, "replace").mockImplementation(replaced as never)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    removeDesktop()
})
const load = () => import("@/features/desktop/session")
const sessionIs = (value: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(value)))

it("sai com navegação completa, que descarta conexões e dados em memória, e mantém as preferências", async () => {
    localStorage.setItem("preferencia", "1")
    sessionIs({})
    const signOut = vi.fn(async () => undefined)
    expect(await (await load()).signOutDesktop(signOut)).toBe(true)
    expect(replaced).toHaveBeenCalledExactlyOnceWith("/sign-in")
    expect(localStorage.getItem("preferencia")).toBe("1")
})

it("não confirma a saída quando a sessão continua aberta ou a rede falha", async () => {
    const { signOutDesktop } = await load()
    sessionIs({ user: { id: "a" } })
    expect(await signOutDesktop(async () => undefined)).toBe(false)
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))))
    expect(await signOutDesktop(async () => undefined)).toBe(false)
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })))
    expect(await signOutDesktop(async () => undefined)).toBe(false)
    expect(replaced).not.toHaveBeenCalled()
})

it("voltar no histórico recarrega em vez de mostrar a página guardada", async () => {
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined)
    const { DesktopProvider } = await import("@/features/desktop/components/DesktopProvider")
    const view = render(<DesktopProvider />)
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }))
    show(false)
    expect(reload).not.toHaveBeenCalled()
    show(true)
    expect(reload).toHaveBeenCalledOnce()
    view.unmount()
    show(true)
    expect(reload).toHaveBeenCalledOnce()
})

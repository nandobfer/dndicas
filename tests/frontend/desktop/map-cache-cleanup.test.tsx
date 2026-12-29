/** @vitest-environment happy-dom */
import { render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

const perfix = vi.hoisted(() => ({ value: { session: null as { user: { id: string } } | null, isLoaded: false } }))
vi.mock("@/features/perfix/components/PerfixProvider", () => ({ useAppSession: () => perfix.value }))

let forgotten: unknown[], invoke: ReturnType<typeof installDesktop>["invoke"]
beforeEach(() => {
    vi.resetModules()
    forgotten = []
    ;({ invoke } = installDesktop({
        desktop_info: () => ({ ...info, capabilities: [...info.capabilities, "desktop.mapCache"] }),
        desktop_cache_forget: ({ target }) => void forgotten.push(target),
    }))
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    removeDesktop()
})

it("cada conta que aparece apaga os mapas das outras; sessão não conferida não apaga nada", async () => {
    const { DesktopIdentity } = await import("@/features/desktop/components/DesktopIdentity")
    const as = (id: string | null, isLoaded = true) => {
        perfix.value = { session: id ? { user: { id } } : null, isLoaded }
        return <DesktopIdentity />
    }
    const view = render(as("ana", false))
    view.rerender(as(null))
    view.rerender(as("ana"))
    await waitFor(() => expect(forgotten).toEqual([{ kind: "others", account: "ana" }]))
    view.rerender(as("bia"))
    await waitFor(() => expect(forgotten).toHaveLength(2))
    expect(forgotten[1]).toEqual({ kind: "others", account: "bia" })
})
it("sair apaga tudo antes de deixar a página", async () => {
    const left = vi.spyOn(window.location, "replace").mockImplementation((() => expect(forgotten).toHaveLength(1)) as never)
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})))
    expect(await (await import("@/features/desktop/session")).signOutDesktop(async () => undefined)).toBe(true)
    expect(left).toHaveBeenCalledOnce()
})
it("aplicativo sem resposta não prende a saída", async () => {
    invoke.mockImplementation((async (command: string) => (command === "desktop_info" ? { ...info, capabilities: [...info.capabilities, "desktop.mapCache"] } : new Promise(() => {}))) as never)
    const left = vi.spyOn(window.location, "replace").mockImplementation((() => {}) as never)
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})))
    expect(await (await import("@/features/desktop/session")).signOutDesktop(async () => undefined)).toBe(true)
    expect(left).toHaveBeenCalledOnce()
})

/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, renderHook, waitFor } from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import { createElement, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

const perfix = vi.hoisted(() => ({ value: { session: null as { user: { id: string } } | null, isLoaded: false } }))
vi.mock("@/features/perfix/components/PerfixProvider", () => ({ useAppSession: () => perfix.value }))
const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "ana" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/" }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false }))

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
it.each([
    [401, true],
    [403, true],
    [404, true],
    [500, false],
])("reabrir pelo endereço antigo com resposta %i: apaga os mapas da campanha = %s", async (status, forgets) => {
    api.get.mockRejectedValue(new AxiosError("recusado", undefined, undefined, undefined, { status } as AxiosResponse))
    const { useCampaign } = await import("@/features/campaigns/hooks/useCampaigns")
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result, unmount } = renderHook(() => useCampaign("c"), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    if (forgets) await waitFor(() => expect(forgotten).toEqual([{ kind: "campaign", campaign: "c" }]))
    // A negociação com o aplicativo já terminou: um pedido indevido teria chegado.
    await (await import("@/features/desktop/runtime")).connectDesktop()
    expect(forgotten).toHaveLength(forgets ? 1 : 0)
    unmount()
    client.clear()
})

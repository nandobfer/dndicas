/** @vitest-environment happy-dom */
import { createEvent, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PlayDto } from "@/features/campaigns/play/dto"
import { installDesktop, removeDesktop } from "./fake-desktop"

let assign: ReturnType<typeof vi.fn>
let stop = () => {}
beforeEach(() => {
    vi.resetModules()
    assign = vi.fn()
    vi.spyOn(window.location, "assign").mockImplementation(assign as never)
})
afterEach(() => {
    stop()
    removeDesktop()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})
async function watch() {
    const { invoke } = installDesktop()
    await (await import("@/features/desktop/runtime")).connectDesktop()
    stop = (await import("@/features/desktop/links")).watchExternalLinks(vi.fn())
    return () => invoke.mock.calls.filter(([command]) => command === "desktop_external_link").map(([, args]) => args?.url)
}
const here = (path: string) => new URL(path, window.location.origin).href
/** Devolve se o clique foi impedido de seguir com a página. */
function press(link: HTMLElement, init: object = {}) {
    const event = createEvent.click(link, init)
    // Clique de verdade: o happy-dom marca os simulados como de script, e o link de script é ignorado.
    Object.defineProperty(event, "isTrusted", { value: true })
    fireEvent(link, event)
    return event.defaultPrevented
}
function click(href: string, props: object = {}, init: object = {}) {
    const view = render(<a href={href} {...props}>ir</a>)
    const stopped = press(screen.getByText("ir"), init)
    view.unmount()
    return stopped
}

it("Revisar, no Escudo, abre na janela em que a pessoa está conectada", async () => {
    const outside = await watch()
    const { PlayStatus } = await import("@/features/campaigns/components/shield/ShieldHeader")
    const dto = { canEdit: true, recordings: [], play: { id: "p1", status: "closed", startedAt: 1, endedAt: 2, when: null } } as unknown as PlayDto
    render(<PlayStatus campaignId="c1" dto={dto} busy={false} unsent={false} paused={false} onEnding={vi.fn()} />)
    const link = screen.getByRole("link", { name: "Revisar" })
    expect(link.getAttribute("target")).toBe("_blank")
    expect(press(link)).toBe(true)
    expect(assign).toHaveBeenCalledExactlyOnceWith(here("/campanhas/c1/sessoes/p1/analise"))
    expect(outside()).toEqual([])
})

it("Ctrl+clique e window.open no próprio site também ficam na janela; o clique comum segue com a página", async () => {
    const outside = await watch()
    expect(click(here("/sheets/a"), {}, { ctrlKey: true })).toBe(true)
    expect(window.open("/regras/b", "_blank")).toBeNull()
    expect(assign.mock.calls.flat()).toEqual([here("/sheets/a"), here("/regras/b")])
    expect(click(here("#topo"))).toBe(false)
    expect(outside()).toEqual([])
})

it("outro site e textos públicos vão para o navegador padrão", async () => {
    const outside = await watch()
    expect(click("https://exemplo.com/a")).toBe(true)
    expect(click(here("/termos"), { target: "_blank" })).toBe(true)
    await vi.waitFor(() => expect(outside()).toEqual(["https://exemplo.com/a", here("/termos")]))
    expect(assign).not.toHaveBeenCalled()
})

it("na mesma origem, só o prefixo publicado é o site", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/mesa")
    const outside = await watch()
    click(here("/mesa/campanhas"), { target: "_blank" })
    click(here("/mesa-outra"), { target: "_blank" })
    expect(assign).toHaveBeenCalledExactlyOnceWith(here("/mesa/campanhas"))
    await vi.waitFor(() => expect(outside()).toEqual([here("/mesa-outra")]))
})

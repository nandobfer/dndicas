/** @vitest-environment happy-dom */
import { act, render } from "@testing-library/react"
import type { Window as HappyWindow } from "happy-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Analytics } from "@/lib/observability/Analytics"
import { trackCampaignAction } from "@/lib/observability/umami"

const script = vi.hoisted(() => vi.fn<(props: { onReady: () => void }) => null>(() => null))
vi.mock("next/script", () => ({ default: script }))
vi.mock("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useSearchParams: () => new URLSearchParams(window.location.search),
}))
const origin = "https://dndicas.com.br"
const track = vi.fn()
const tracker = () => <Analytics websiteId="site" scriptUrl="https://analytics.nandoburgos.dev/script.js" />
const navigate = (url: string) => (window as unknown as HappyWindow).happyDOM.setURL(url)
const ready = () => act(() => script.mock.lastCall![0].onReady())

beforeEach(() => {
    vi.stubGlobal("umami", { track })
    document.title = "Título privado"
    navigate(origin + "/campanhas/segredo?email=privado#hash")
})
afterEach(() => { vi.unstubAllGlobals() })

it("aguarda o único tracker manual e substitui todo o payload inclusive em navegação SPA", () => {
    const view = render(tracker())
    expect(script).toHaveBeenCalledOnce()
    expect(script.mock.calls[0][0]).toMatchObject({ "data-auto-track": "false", "data-website-id": "site", "data-do-not-track": "true" })
    expect(track).not.toHaveBeenCalled()
    ready()
    for (const path of ["/campanhas/segredo?mesa=1&token=privado", "/campanhas/segredo?mesa=1#hash", "/campanhas/convite/token-privado",
        "/campanhas/segredo/sessoes/gravacao/analise", "/campanhas-maddox/segredo/mesa", "/spells/segredo", "/reset-password/segredo", "/desconhecido"]) {
        navigate(origin + path)
        view.rerender(tracker())
    }
    const urls = ["/campanhas/lobby", "/campanhas/mesa", "/campanhas/convite", "/campanhas/sessoes", "/campanhas-maddox/mesa", "/spells/detalhe"]
    expect(track.mock.calls).toEqual(urls.map((path) => [{ website: "site", hostname: "dndicas.com.br", url: origin + path }]))
})

it("envia só o evento confirmado e a rota fixa; ignora falha do script e desmontagem", () => {
    const view = render(tracker())
    ready()
    track.mockRejectedValueOnce(Error("bloqueado"))
    trackCampaignAction("mesa_rolagem_confirmada")
    expect(track).toHaveBeenLastCalledWith({ website: "site", hostname: "dndicas.com.br", url: origin + "/campanhas/mesa", name: "mesa_rolagem_confirmada" })
    view.unmount()
    trackCampaignAction("campanha_criada")
    expect(track).toHaveBeenCalledTimes(2)
})

it("recusa uma origem diferente mesmo se o script for carregado", () => {
    navigate("https://preview.example.org/campanhas")
    render(tracker())
    ready()
    trackCampaignAction("campanha_criada")
    expect(track).not.toHaveBeenCalled()
})

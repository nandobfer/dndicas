/** @vitest-environment happy-dom */
import { useEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { NetworkView } from "@/features/campaigns/components/network/NetworkView"
import type { NetworkSurface } from "@/features/campaigns/components/network/network-context"
import { SessionBackLink } from "@/features/campaigns/components/network/NetworkBackLink"
import { NETWORK_START, parseNetwork, type NetworkSpot } from "@/features/campaigns/network/links"
import type { NetworkDto, NetworkLinkDto, NetworkNodeDto } from "@/features/campaigns/network/types"

const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }))
const url = vi.hoisted(() => ({ query: "" }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/campanhas/c1", useSearchParams: () => new URLSearchParams(url.query) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))

const ID = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const [STRAHD, IREENA, CULT, DUKE] = [ID(1), ID(2), ID(3), ID(4)]
const node = (id: string, title: string, over: Partial<NetworkNodeDto> = {}, mode: "party" | "master" = "party"): NetworkNodeDto => ({ id, kind: "npc", title, aliases: [], status: "alive", portraitUrl: null, master: { revision: 5, visibility: { mode, memberIds: [] }, twins: [] }, ...over })
const link = (from: string, to: string, over: Partial<NetworkLinkDto> = {}): NetworkLinkDto => {
    const key = over.key ?? "k1"
    return { id: `${from}:${key}`, key, from, to, type: null, detail: null, mutual: false, label: "", context: "", doubtful: false, ended: false, since: null, until: null, ...over }
}
const sessions = [
    { id: "s1", startedAt: Date.UTC(2026, 0, 10, 15) },
    { id: "s2", startedAt: Date.UTC(2026, 1, 10, 15), title: "O baile" },
]
const moment = (session: string) => ({ session, link: `/campanhas/c1/sessoes/${session}?at=99` })

let data: NetworkDto
let spot: NetworkSpot
const writes = () => http.request.mock.calls.map(([config]) => config as { method: string; url: string; data: Record<string, unknown>; headers: Record<string, string> })

beforeEach(() => {
    vi.clearAllMocks()
    url.query = ""
    data = {
        canEdit: true,
        at: null,
        nodes: [node(STRAHD, "Strahd"), node(IREENA, "Ireena"), node(CULT, "Culto", { kind: "faction", status: null }), node(DUKE, "Duque", {}, "master")],
        links: [
            link(STRAHD, IREENA, { key: "old", type: "alliance", label: "protetor", ended: true, since: moment("s1"), until: moment("s2") }),
            link(STRAHD, IREENA, { key: "new", type: "rivalry", label: "persegue", context: "Quer levá-la ao castelo.", since: moment("s2") }),
            link(IREENA, CULT, { type: "debt", doubtful: true }),
        ],
        sessions,
    }
    http.get.mockImplementation(async () => ok(data))
    http.request.mockResolvedValue(ok({ link: `${STRAHD}:x`, revision: 6 }))
})

const SURFACE: NetworkSurface = { campaignId: "c1", place: "preparacao", windowed: false, members: [] }
function Host({ surface, start, as }: { surface: NetworkSurface; start: Partial<NetworkSpot>; as: string | null }) {
    const [state, setState] = useState<NetworkSpot>({ ...NETWORK_START, ...start })
    useEffect(() => {
        spot = state
    }, [state])
    return <NetworkView surface={surface} as={as} spot={state} go={(next) => setState((before) => ({ ...before, ...next }))} />
}
const open = async (start: Partial<NetworkSpot> = {}, { surface = {}, as = null }: { surface?: Partial<NetworkSurface>; as?: string | null } = {}) => {
    const view = renderWithQueryClient(<Host surface={{ ...SURFACE, ...surface }} start={start} as={as} />)
    await screen.findByTestId("network-view")
    return view
}
const pair = `${STRAHD}-${IREENA}`
const choose = async (name: string, option: string | RegExp) => {
    fireEvent.click(screen.getByRole("combobox", { name }))
    fireEvent.click(await screen.findByRole("option", { name: option }))
}

describe("explorar", () => {
    it("começa pelas entidades mais ligadas e abre uma no centro", async () => {
        await open()
        fireEvent.click(screen.getByRole("button", { name: /Ireena.*2 ligações/ }))
        expect(spot.focus).toBe(IREENA)
        // Sem largura medida, a lista é o padrão.
        const list = await screen.findByTestId("network-list")
        expect(within(list).getByTestId(`network-row-${STRAHD}`).textContent).toContain("Rivalidade: persegue")
        expect(within(list).getByTestId(`network-row-${CULT}`).textContent).toContain("Não confirmada")
    })

    it("mostra uma linha por par no mapa e não recria os objetos ao passar o cursor nem ao abrir o vínculo", async () => {
        const { flowItems } = await import("../../../helpers/xyflow")
        await open({ focus: STRAHD, mode: "mapa" })
        const line = await screen.findByTestId(`network-line-${pair}`)
        expect(line.getAttribute("aria-label")).toBe("Rivalidade: persegue, de Strahd para Ireena")
        const before = { nodes: flowItems.nodes, edges: flowItems.edges }
        const same = () => {
            expect(flowItems.nodes).toHaveLength(before.nodes.length)
            flowItems.nodes.forEach((item, i) => expect(item).toBe(before.nodes[i]))
            flowItems.edges.forEach((item, i) => expect(item).toBe(before.edges[i]))
        }
        const strahd = screen.getByTestId(`network-node-${STRAHD}`)
        fireEvent.mouseEnter(strahd)
        same()
        fireEvent.mouseLeave(strahd)
        same()
        fireEvent.click(line)
        await screen.findByTestId("network-panel")
        expect(spot.pair).toBe(pair)
        same()
    })

    it("abre os vizinhos que faltam a pedido", async () => {
        await open({ focus: STRAHD, mode: "mapa" })
        expect(screen.queryByTestId(`network-node-${CULT}`)).toBeNull()
        fireEvent.click(await screen.findByRole("button", { name: "Mostrar mais ligações de Ireena: faltam 1" }))
        expect(await screen.findByTestId(`network-node-${CULT}`)).toBeTruthy()
    })

    it("só usa vínculo não confirmado no caminho quando a pessoa pede, com aviso", async () => {
        await open({ focus: STRAHD, to: CULT })
        const box = await screen.findByTestId("network-path")
        expect(box.textContent).toContain("Nenhum caminho até Culto")
        fireEvent.click(within(box).getByRole("checkbox", { name: "Usar vínculos não confirmados" }))
        await waitFor(() => expect(within(screen.getByTestId("network-path")).getAllByRole("listitem").map((item) => item.textContent?.trim())).toEqual(["Strahd", "Ireena", "Culto"]))
        expect(screen.getByTestId("network-path").textContent).toContain("pode não ser verdade")
    })

    it("esconde os encerrados até a pessoa pedir", async () => {
        await open({ focus: STRAHD })
        const row = () => screen.getByTestId(`network-row-${IREENA}`).textContent
        expect(row()).not.toContain("protetor")
        fireEvent.click(screen.getByRole("button", { name: "Filtros" }))
        fireEvent.click(await screen.findByRole("checkbox", { name: "Mostrar encerrados" }))
        await waitFor(() => expect(row()).toContain("Aliança: protetor"))
    })
})

describe("origem e evolução", () => {
    it("conta a história na ordem das sessões e leva à origem guardando a posição", async () => {
        await open({ focus: STRAHD, pair, natures: ["rivalry"] })
        const cards = within(await screen.findByRole("list", { name: "Evolução do vínculo" })).getAllByRole("listitem")
        expect(cards.map((card) => /protetor|persegue/.exec(card.textContent!)![0])).toEqual(["protetor", "persegue"])
        const href = within(cards[1]!).getByRole("link", { name: /Abrir a origem/ }).getAttribute("href")!
        const params = new URL(href, "https://x").searchParams
        expect(params.get("at")).toBe("99")
        expect(params.get("volta")).toBe("preparacao")
        expect(parseNetwork(new URLSearchParams(params.get("rede")!))).toEqual({ ...NETWORK_START, focus: STRAHD, pair, natures: ["rivalry"] })
    })

    it("mostra a rede como estava numa sessão e volta para hoje", async () => {
        await open({ focus: STRAHD, pair })
        fireEvent.click((await screen.findAllByRole("button", { name: /Ver a rede como estava em .*O baile/ }))[0]!)
        await waitFor(() => expect(http.get).toHaveBeenLastCalledWith("/campaigns/c1/network", expect.objectContaining({ params: { at: "s2" } })))
        fireEvent.click(await screen.findByRole("button", { name: "Voltar para hoje" }))
        expect(spot).toMatchObject({ at: null, focus: STRAHD, pair })
    })

    it("na janela da mesa, a sessão abre em outra aba", async () => {
        await open({ focus: STRAHD, pair }, { surface: { windowed: true } })
        const [first] = await screen.findAllByRole("link", { name: /Abrir a origem/ })
        expect(first!.getAttribute("target")).toBe("_blank")
        expect(first!.getAttribute("href")).toBe("/campanhas/c1/sessoes/s1?at=99")
    })

    it("a página da sessão volta à rede só com uma posição válida", () => {
        url.query = `volta=preparacao&rede=${encodeURIComponent(`foco=${STRAHD}&encerrados=sim`)}`
        const { unmount } = renderWithQueryClient(<SessionBackLink campaignId="c1" />)
        const back = screen.getByRole("link", { name: "← Voltar à rede" }).getAttribute("href")!
        expect(back).toContain("area=rede")
        expect(back).toContain(`foco=${STRAHD}`)
        unmount()
        url.query = "volta=https://mal.example&rede=x"
        renderWithQueryClient(<SessionBackLink campaignId="c1" />)
        expect(screen.getByRole("link", { name: "← Voltar à campanha" })).toBeTruthy()
    })
})

describe("editar", () => {
    it("cria um vínculo e diz quem vai vê-lo", async () => {
        await open({ focus: STRAHD })
        fireEvent.click(screen.getByRole("button", { name: "Vínculo" }))
        const dialog = await screen.findByTestId("network-dialog")
        expect(within(dialog).getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true)
        fireEvent.click(within(dialog).getByRole("button", { name: "Para: escolher entidade" }))
        fireEvent.click(await screen.findByRole("option", { name: /Culto/ }))
        expect(await within(dialog).findByText("O grupo inteiro vê este vínculo.")).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("checkbox", { name: /Só mestre/ }))
        expect(within(dialog).getByText("Só você vê este vínculo.")).toBeTruthy()
        await choose("Natureza do vínculo", "Influência")
        fireEvent.change(within(dialog).getByLabelText("Contexto"), { target: { value: " Manda no culto. " } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        const [sent] = writes()
        expect(sent).toMatchObject({ method: "post", url: "/campaigns/c1/network/links", headers: { "If-Match": "5" }, data: { from: STRAHD, to: CULT, type: "influence", context: "Manda no culto.", hidden: true, doubtful: false, since: null } })
        await waitFor(() => expect(screen.queryByTestId("network-dialog")).toBeNull())
        expect(spot.pair).toBe(`${STRAHD}-${CULT}`)
    })

    it("no conflito, mantém o que foi escrito e reenvia com a revisão de agora e o mesmo id", async () => {
        await open({ focus: STRAHD })
        fireEvent.click(screen.getByRole("button", { name: "Vínculo" }))
        const dialog = await screen.findByTestId("network-dialog")
        fireEvent.click(within(dialog).getByRole("button", { name: "Para: escolher entidade" }))
        fireEvent.click(await screen.findByRole("option", { name: /Culto/ }))
        fireEvent.change(within(dialog).getByLabelText("Descrição curta"), { target: { value: "fundou" } })
        http.request.mockRejectedValueOnce(failure(409, "Esta entrada mudou.", "ENTRY_CONFLICT"))
        data = { ...data, nodes: data.nodes.map((item) => (item.id === STRAHD ? { ...item, master: { ...item.master!, revision: 9 } } : item)) }
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        expect((await within(dialog).findByRole("alert")).textContent).toContain("continua aqui")
        expect(within(dialog).getByLabelText<HTMLInputElement>("Descrição curta").value).toBe("fundou")
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()).toHaveLength(2))
        expect(writes()[1]!.headers["If-Match"]).toBe("9")
        expect(writes()[1]!.data.id).toBe(writes()[0]!.data.id)
    })

    it("registra a mudança: encerra o atual e começa outro na sessão", async () => {
        await open({ focus: STRAHD, pair })
        fireEvent.click(await screen.findByRole("button", { name: "Registrar mudança: Rivalidade: persegue" }))
        const dialog = await screen.findByTestId("network-dialog")
        await choose("Natureza do vínculo", "Aliança")
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        expect(writes()[0]).toMatchObject({ method: "post", url: `/campaigns/c1/network/links/${STRAHD}/new/change`, data: { session: "s2", type: "alliance", label: "" } })
        expect(writes()[0]!.data).not.toHaveProperty("to")
    })

    it("ao editar, envia só o que mudou", async () => {
        await open({ focus: STRAHD, pair })
        fireEvent.click(await screen.findByRole("button", { name: "Editar vínculo: Rivalidade: persegue" }))
        const dialog = await screen.findByTestId("network-dialog")
        fireEvent.click(within(dialog).getByRole("checkbox", { name: /Não confirmada/ }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        expect(writes()[0]).toMatchObject({ method: "patch", data: { doubtful: true } })
        expect(Object.keys(writes()[0]!.data)).toEqual(["doubtful"])
    })

    it("excluir pede confirmação e volta ao par quando sobra história", async () => {
        await open({ focus: STRAHD, pair })
        fireEvent.click(await screen.findByRole("button", { name: "Excluir vínculo: Rivalidade: persegue" }))
        const confirm = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
        fireEvent.click(within(await confirm).getByRole("button", { name: "Excluir" }))
        await waitFor(() => expect(writes()[0]).toMatchObject({ method: "delete", url: `/campaigns/c1/network/links/${STRAHD}/new` }))
        await waitFor(() => expect(spot.pair).toBe(pair))
    })
})

describe("leitor", () => {
    it("sem edição, não oferece nenhuma escrita, e pede a leitura do membro escolhido", async () => {
        data = { ...data, canEdit: false, nodes: data.nodes.slice(0, 3).map(({ master: _master, ...rest }) => rest) }
        await open({ focus: STRAHD, pair }, { as: "m2" })
        await screen.findByTestId("network-panel")
        expect(http.get).toHaveBeenCalledWith("/campaigns/c1/network", expect.objectContaining({ params: { as: "m2" } }))
        for (const name of [/^Vínculo$/, /Editar/, /Registrar mudança/, /Excluir/]) expect(screen.queryByRole("button", { name })).toBeNull()
        expect(screen.queryByText(/vê este vínculo/)).toBeNull()
    })

    it("não diz por que a entidade do link não está disponível", async () => {
        await open({ focus: ID(99) })
        expect(screen.getByText(/A entidade escolhida não está disponível/)).toBeTruthy()
    })

    it("avisa o mestre de uma possível duplicata, sem juntar", async () => {
        data = { ...data, nodes: [...data.nodes, node(ID(7), "Strahd")].map((item) => (item.id === STRAHD ? { ...item, master: { ...item.master!, twins: [ID(7)] } } : item)) }
        await open({ focus: STRAHD })
        expect(await screen.findByText(/Possível duplicata/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Ver Strahd (NPC)" }))
        expect(spot.focus).toBe(ID(7))
    })

    it("erro de carga oferece nova tentativa", async () => {
        http.get.mockRejectedValueOnce(failure(502, "fora"))
        renderWithQueryClient(<Host surface={SURFACE} start={{}} as={null} />)
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await screen.findByTestId("network-view")).toBeTruthy()
    })
})

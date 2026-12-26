/** @vitest-environment happy-dom */
import { beforeEach, it, expect, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithQueryClient } from "../test-utils"
import { emptyLobby } from "./lobby-api"
import { CampaignsPage } from "@/features/campaigns/components/CampaignsPage"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { InviteAcceptPage } from "@/features/campaigns/components/InviteAcceptPage"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"
import { campaignsPresenceChannel, campaignsUserChannel } from "@/lib/pusher/channel-names"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { initialChannels } from "@/features/campaigns/sound/playback"
import { EventEmitter } from "node:events"
import { TooltipProvider } from "@/core/ui/tooltip"
import { trackCampaignAction } from "@/lib/observability/umami"

vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1" }) }))
// A mesa também consulta o som, que tem formato próprio: os casos daqui respondem só pela campanha.
const silence = () => ({ data: { success: true, data: { now: Date.now(), channels: initialChannels() } } })
// O banco de personagens preparados tem os próprios testes: aqui fica vazio.
// A lista também pergunta pelas cópias de preparação (DND-146): aqui não há nenhuma.
const noDrafts = { canEdit: false, ai: { available: false, reason: null }, images: false, defaults: { count: 1, level: 1 }, batches: [], drafts: [], balance: null }
const get = async (path: string, ...rest: unknown[]) => (path.endsWith("/sound") ? silence() : path.endsWith("/pregen-drafts") ? ok(noDrafts) : path === "/campaigns/adventures/copies" || path.endsWith("/pregens") ? { data: { success: true, data: [] } } : (emptyLobby(path) ?? api.get(path, ...rest)))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { ...api, get: (path: string, ...rest: unknown[]) => get(path, ...rest) } }))
class Channel extends EventEmitter {
    bind = this.on
    unbind = this.off
}
const channels = new Map<string, Channel>()
// Como no cliente real: quem pede o mesmo canal divide a assinatura, e ela só acaba quando todos soltam.
const holders = new Map<string, number>()
const connection = new Channel()
let available = false
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => available,
    getPusherClient: () => ({ connection }),
    acquireChannel: (name: string) => {
        const ch = channels.get(name) ?? new Channel()
        channels.set(name, ch)
        holders.set(name, (holders.get(name) ?? 0) + 1)
        return ch
    },
    releaseChannel: (name: string) => {
        const left = (holders.get(name) ?? 1) - 1
        holders.set(name, left)
        if (!left) channels.delete(name)
    },
}))

const ok = (data: unknown) => ({ data: { success: true, data } })
const me: CampaignMember = { id: "m1", name: "Ana", role: "owner", userId: "u1", avatarUrl: null, primaryColor: "#ffaa00" }
const player: CampaignMember = { ...me, id: "m2", name: "Bia", role: "player", userId: "u2", primaryColor: "#00ff00" }
const campaign: Campaign = {
    id: "c1",
    name: "Ilha",
    system: "dnd",
    description: "Aventura",
    ownerName: "Ana",
    members: [me, player],
    me,
    updatedAt: new Date().toISOString(),
    status: "active",
    coverUrl: null,
    accessVersion: 1,
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const confirm = async (name: string) => fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name }))
beforeEach(() => {
    vi.clearAllMocks()
    channels.clear()
    holders.clear()
    available = false
    api.get.mockImplementation(async (path: string) => ok(path.endsWith("/invite") ? { token: "abc" } : campaign))
})

it('oferece chamada no lobby ativo e não solicita ingresso na abertura',async()=>{
 const view=renderWithQueryClient(<CampaignPage campaignId="c1"/>)
 expect(await screen.findByRole('button',{name:'Entrar na chamada'})).toBeTruthy()
 expect(api.post).not.toHaveBeenCalled()
 view.unmount()
 api.get.mockResolvedValue(ok({...campaign,status:'archived'}))
 renderWithQueryClient(<CampaignPage campaignId="c1"/>)
 await screen.findByText('Ilha')
 expect(screen.queryByText('Voz e vídeo')).toBeNull()
})
const noScenes = { items: [], broken: [], published: [], active: null, version: 0 }
it.each([me,player])('entra sem cena e volta sem sair da campanha: $name',async(member)=>{
 api.get.mockImplementation(async(path:string)=>ok(path.endsWith('/table')?{version:0,activeScene:null}:path.endsWith('/scenes')?noScenes:{...campaign,me:member}))
 const view=renderWithQueryClient(<CampaignPage campaignId="c1" table/>)
 expect(await screen.findByText(member===me?'Nenhuma cena ativa':'Aguardando uma cena',{}, {timeout:10000})).toBeTruthy()
 expect(!!screen.queryByText('Criar cena')).toBe(member===me)
 expect(screen.getByText('Voltar ao lobby').closest('a')?.getAttribute('href')).toBe('/campanhas/c1')
 expect(api.post).not.toHaveBeenCalled();view.unmount()
})
it.each([me, player])("consulta rolagens após a exclusão da cena ativa: $name", async (member) => {
    const result = { rollId: "r", createdAt: campaign.updatedAt, terms: [{ dice: "d6", quantity: 1, results: [5] }], mode: "normal", modifier: 0, diceTotal: 5, total: 5 }
    api.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/table")) return ok({ version: 3, activeScene: null })
        if (path.endsWith("/table/rolls")) return ok({ items: [{ sequence: 2, author: me, result }], more: false })
        if (path.endsWith("/scenes")) return ok(noScenes)
        return ok({ ...campaign, me: member })
    })
    renderWithQueryClient(<CampaignPage campaignId="c1" table />)
    fireEvent.click(await screen.findByRole("button", { name: "Histórico de dados" }))
    expect(await screen.findByLabelText(/Total 5:/)).toBeTruthy()
    expect(screen.queryByLabelText("Adicionar d6")).toBeNull()
    click("Fechar histórico")
    expect(screen.queryByLabelText(/Total 5:/)).toBeNull()
    click("Histórico de rolagens")
    expect(screen.getByRole("button", { name: "Histórico de dados" })).toHaveAttribute("aria-expanded", "true")
    expect(await screen.findByLabelText(/Total 5:/)).toBeTruthy()
    expect(screen.getAllByRole("complementary")).toHaveLength(1)
    click("Histórico de dados")
    expect(screen.queryByRole("complementary")).toBeNull()
})
it.each([401, 403, 404])("mantém o histórico sem cena aberto e sem rolagens após recusa HTTP %i", async (status) => {
    // No 403, simula a revogação entre páginas, com a primeira ainda no cache.
    let firstPage = status === 403
    api.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/table")) return ok({ version: 3, activeScene: null })
        if (!path.endsWith("/table/rolls")) return ok({ ...campaign, me: player })
        if (!firstPage) throw { isAxiosError: true, response: { status } }
        firstPage = false
        const result = { rollId: "r", createdAt: campaign.updatedAt, terms: [{ dice: "d6", quantity: 1, results: [5] }], mode: "normal", modifier: 0, diceTotal: 5, total: 5 }
        return ok({ items: [{ sequence: 2, author: me, result }], more: true })
    })
    renderWithQueryClient(<CampaignPage campaignId="c1" table />)
    const toggle = await screen.findByRole("button", { name: "Histórico de dados" })
    fireEvent.click(toggle)
    if (status === 403) {
        expect(await screen.findByLabelText(/Total 5:/)).toBeTruthy()
        click("Carregar anteriores")
    }
    expect(await screen.findByText("Acesso ao histórico indisponível")).toBeTruthy()
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(screen.queryByLabelText(/Total 5:/)).toBeNull()
    expect(screen.queryByText("Carregar anteriores")).toBeNull()
    click("Fechar histórico")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Acesso ao histórico indisponível")).toBeNull()
})
it("lista por estado com fallback de capa e excesso de participantes", async () => {
    api.get.mockResolvedValue(
        ok([
            { ...campaign, members: [me, ...Array.from({ length: 6 }, (_, i) => ({ ...player, id: String(i) }))] },
            { ...campaign, name: "Serra", status: "archived", id: "c2", coverUrl: "/capa" },
        ]),
    )
    renderWithQueryClient(<CampaignsPage />)
    expect(screen.getByLabelText("Carregando campanhas")).toBeTruthy()
    expect((await screen.findByRole("link", { name: "Abrir a campanha Ilha" })).getAttribute("href")).toBe("/campanhas/c1")
    expect(screen.getByText("Mestre: Ana")).toBeTruthy()
    expect(screen.getByText("+2")).toBeTruthy()
    expect(screen.getByTestId("campaign-cover-swords")).toBeTruthy()
    fireEvent.click(screen.getByText("Arquivadas"))
    expect(await screen.findByText("Serra")).toBeTruthy()
    expect(screen.getByTestId("campaign-cover-image").getAttribute("src")).toBe("/capa")
    expect(screen.queryByText("Ilha")).toBeNull()
})
it("cria no estado vazio e segue diretamente ao lobby", async () => {
    api.get.mockResolvedValue(ok([]))
    api.post.mockResolvedValue(ok(campaign))
    renderWithQueryClient(<CampaignsPage />)
    await screen.findByText("Nenhuma campanha por aqui")
    click("Nova campanha")
    const dialog = within(await screen.findByRole("dialog"))
    expect(dialog.queryByText(/rigor|entrevista|Maddox/i)).toBeNull()
    fireEvent.change(dialog.getByLabelText(/Nome da campanha/), { target: { value: "Ilha" } })
    fireEvent.click(dialog.getByRole("button", { name: "Criar campanha" }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/campanhas/c1"))
    expect(api.post).toHaveBeenCalledWith("/campaigns", { name: "Ilha", description: "", format: "campaign" })
    expect(trackCampaignAction).toHaveBeenCalledExactlyOnceWith("campanha_criada")
})
it("mostra erro e não tenta recuperar dados pelo Maddox", async () => {
    api.get.mockRejectedValue(new Error("offline"))
    renderWithQueryClient(<CampaignsPage />)
    await screen.findByText("Não foi possível carregar suas campanhas")
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(["/campaigns"])
})
it("copia, confirma renovação e cancela a remoção", async () => {
    const writeText = vi.fn()
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    api.post.mockResolvedValue(ok({ token: "novo" }))
    renderWithQueryClient(<CampaignPage campaignId="c1" />)
    await screen.findByLabelText("Link de convite")
    click("Copiar link")
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/campanhas/convite/abc`)
    click("Gerar novo link")
    expect(api.post).not.toHaveBeenCalled()
    await confirm("Gerar novo link")
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Link de convite").value).toContain("/campanhas/convite/novo"))
    click("Remover Bia")
    await confirm("Voltar")
    expect(api.delete).not.toHaveBeenCalled()
    expect(screen.getAllByText(/Presença indisponível/)).toHaveLength(2)
})
it("edita e exige confirmação de arquivamento", async () => {
    api.patch.mockResolvedValue(ok(campaign))
    renderWithQueryClient(<CampaignPage campaignId="c1" />)
    await screen.findByText("Ilha")
    click("Editar")
    fireEvent.change(await screen.findByLabelText(/Nome da campanha/), { target: { value: "Serra" } })
    click("Salvar alterações")
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Serra", description: "Aventura" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    click("Arquivar campanha")
    expect(api.post).not.toHaveBeenCalled()
    await confirm("Arquivar campanha")
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/campaigns/c1/archive"))
})
it("jogador só escolhe a própria cor e confirma a saída", async () => {
    api.get.mockResolvedValue(ok({ ...campaign, me: player }))
    renderWithQueryClient(<CampaignPage campaignId="c1" />)
    await screen.findByText("Ilha")
    expect(screen.queryByText("Editar")).toBeNull()
    expect(screen.queryByText("Convidar jogadores")).toBeNull()
    fireEvent.change(screen.getByLabelText("Cor personalizada"), { target: { value: "#abcdef" } })
    click("Salvar cor")
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1/members/me/color", { primaryColor: "#abcdef" }))
    click("Sair da campanha")
    await confirm("Sair da campanha")
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/campanhas"))
})
it.each([false, true])("convite humano com participação prévia %s", async (alreadyMember) => {
    api.get.mockResolvedValue(ok({ campaignId: "c1", ownerName: "Ana", name: "Ilha", memberCount: 2, alreadyMember, presentation: null, characters: { create: true, link: true, pregens: null } }))
    api.post.mockResolvedValue(ok({ campaignId: "c1" }))
    renderWithQueryClient(<InviteAcceptPage token="abc" />)
    await screen.findByText("Ilha")
    click(alreadyMember ? "Abrir campanha" : "Entrar na campanha")
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/campanhas/c1"))
    expect(api.get.mock.calls[0][0]).toBe("/campaigns/invites/abc")
    expect(api.post).toHaveBeenCalledTimes(alreadyMember ? 0 : 1)
    if (alreadyMember) expect(trackCampaignAction).not.toHaveBeenCalled()
    else expect(trackCampaignAction).toHaveBeenCalledExactlyOnceWith("convite_aceito")
})
it("deduplica presença, recupera estado, troca canal e sai ao perder acesso", async () => {
    available = true
    api.get.mockImplementation(async (path: string) => ok(path.endsWith("/presence") ? { version: 1, online: ["u1", "u1"] } : { ...campaign, me: player }))
    renderWithQueryClient(<CampaignPage campaignId="C1" />)
    const ch = campaignsPresenceChannel("c1", 1, player.userId),
        user = campaignsUserChannel("u1")
    await waitFor(() => expect(channels.has(ch)).toBe(true))
    const sync = () =>
        act(() => {
            channels.get(ch)!.emit("pusher:subscription_succeeded")
        })
    sync()
    expect(await screen.findAllByText("Online")).toHaveLength(1)
    expect(api.get).toHaveBeenCalledWith("/campaigns/c1/presence", expect.anything())
    act(() => {
        connection.emit("state_change")
    })
    expect(screen.getAllByText(/Presença indisponível/)).toHaveLength(2)
    sync()
    api.get.mockResolvedValue(ok({ ...campaign, me: player, accessVersion: 2, name: "Serra" }))
    act(() => {
        channels.get(user)!.emit("pusher:subscription_succeeded")
    })
    await screen.findByText("Serra")
    await waitFor(() => expect(channels.has(campaignsPresenceChannel("c1", 2, player.userId))).toBe(true))
    expect(channels.has(ch)).toBe(false)
    act(() => {
        channels.get(user)!.emit(CAMPAIGN_EVENTS.revoked, { campaignId: "c1" })
    })
    expect(router.replace).toHaveBeenCalledWith("/campanhas")
    expect(screen.queryByText("Serra")).toBeNull()
    expect(channels.has(campaignsPresenceChannel("c1", 2, player.userId))).toBe(false)
})

it("perder o acesso apaga da memória tudo daquela campanha e nada das outras", async () => {
    available = true
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const sections = ["plan", "atlas", "network", "coherence", "materials", "journal"]
    for (const id of ["c1", "c2"]) for (const section of sections) client.setQueryData(["campaigns", "u1", id, section], `SEGREDO-${id}`)
    api.get.mockResolvedValue(ok({ ...campaign, me: player }))
    render(<QueryClientProvider client={client}><CampaignPage campaignId="c1" /></QueryClientProvider>)
    await waitFor(() => expect(channels.has(campaignsUserChannel("u1"))).toBe(true))
    act(() => {
        channels.get(campaignsUserChannel("u1"))!.emit(CAMPAIGN_EVENTS.revoked, { campaignId: "c1" })
    })
    expect(sections.map((section) => client.getQueryData(["campaigns", "u1", "c1", section]))).toEqual(sections.map(() => undefined))
    expect(client.getQueryData(["campaigns", "u1", "c2", "plan"])).toBe("SEGREDO-c2")
})

it("remove Voo e Deslocamento do NPC e preserva Nado ao reabrir a ficha", async () => {
    let source: Record<string, string> = { _id: "pet", name: "Grifo", speed: "9m", flySpeed: "18m", swimSpeed: "6m" }
    const npc = { id: "pet", instanceNumber: 1, revision: 1, sourceKind: "monster", hpCurrent: 4, hpMax: 6, hpTemp: 0, access: { read: true, edit: true, move: true } }
    api.get.mockImplementation(async (path: string) => ok(path.endsWith("/npcs") ? [{ ...npc, source }] : path.endsWith("/characters") ? [] : campaign))
    const save = vi.fn(async (_url: string, init: RequestInit) => {
        const { statBlock } = JSON.parse(String(init.body))
        source = { ...source }
        for (const key of Object.keys(statBlock)) if (statBlock[key] === null) delete source[key]
        return Response.json({ data: { ...npc, source } })
    })
    vi.stubGlobal("fetch", save)
    try {
        renderWithQueryClient(<TooltipProvider><CampaignPage campaignId="c1" /></TooltipProvider>)
        fireEvent.click(await screen.findByText("NPCs"))
        fireEvent.click(await screen.findByText("Editar NPC"))
        await screen.findByDisplayValue("18m")
        click("Remover Voo")
        click("Remover Deslocamento")
        fireEvent.click(screen.getByText("Salvar Alterações"))
        await waitFor(() => expect(screen.queryByText("Salvar Alterações")).toBeNull())
        expect(JSON.parse(String(save.mock.calls[0][1].body))).toEqual({ statBlock: { flySpeed: null, speed: null } })
        fireEvent.click(screen.getByText("Editar NPC"))
        await screen.findByDisplayValue("6m")
        expect(screen.getByLabelText("Adicionar Voo")).toBeTruthy()
        expect(screen.getByLabelText("Adicionar Deslocamento")).toBeTruthy()
    } finally {
        vi.unstubAllGlobals()
    }
})

it("renomeia o Mímico no formulário da campanha sem revalidar a descrição e o dano herdados", async () => {
    const source = {
        _id: "pet", name: "Mímico", description: "Baú", actions: [{ _id: "a", label: "Salto", description: "Dano", hitRoll: "(2d6 + 3)" }],
    }
    const npc = { id: "pet", instanceNumber: 1, revision: 1, source, sourceKind: "monster", hpCurrent: 4, hpMax: 6, hpTemp: 0, access: { read: true, edit: true, move: true } }
    api.get.mockImplementation(async (path: string) => ok(path.endsWith("/npcs") ? [npc] : path.endsWith("/characters") ? [] : campaign))
    const save = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data: npc }))
    vi.stubGlobal("fetch", save)
    try {
        renderWithQueryClient(<TooltipProvider><CampaignPage campaignId="c1" /></TooltipProvider>)
        fireEvent.click(await screen.findByText("NPCs"))
        fireEvent.click(await screen.findByText("Editar NPC"))
        fireEvent.change(await screen.findByDisplayValue("Mímico"), { target: { value: "Arca" } })
        fireEvent.click(screen.getByText("Salvar Alterações"))
        await waitFor(() => expect(save).toHaveBeenCalledWith("/api/campaigns/c1/npcs/pet", expect.objectContaining({ method: "PATCH" })))
        expect(JSON.parse(String(save.mock.calls[0][1].body))).toEqual({ statBlock: { name: "Arca" } })
    } finally {
        vi.unstubAllGlobals()
    }
})

it.each([false, true])("retira o NPC delegado pelo canal privado sem remover o participante do lobby (editor aberto: %s)", async (edit) => {
    available = true
    let delegated = true
    const npc = { id: "pet", instanceNumber: 1, revision: 2, source: { _id: "pet", name: "Lobo" }, sourceKind: "monster", hpCurrent: 4, hpMax: 6, hpTemp: 0, access: { read: true, edit, move: true } }
    api.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/npcs")) return ok(delegated ? [npc] : [])
        if (path.endsWith("/characters")) return ok([])
        return ok({ ...campaign, me: { ...player, userId: "u1" } })
    })
    renderWithQueryClient(<TooltipProvider><CampaignPage campaignId="c1" /></TooltipProvider>)
    fireEvent.click(await screen.findByText("NPCs"))
    expect(await screen.findByText("Lobo")).toBeInTheDocument()
    if (edit) {
        fireEvent.click(screen.getByText("Editar NPC"))
        const field = await screen.findByDisplayValue("Lobo")
        fireEvent.change(field, { target: { value: "Rascunho delegado" } })
        expect(screen.getByDisplayValue("Rascunho delegado")).toBeInTheDocument()
    } else expect(screen.queryByText("Editar NPC")).toBeNull()
    api.get.mockClear()
    delegated = false
    act(() => { channels.get(campaignsUserChannel("u1"))!.emit(CAMPAIGN_EVENTS.control, { campaignId: "c1" }) })
    await waitFor(() => expect(screen.queryByText("Lobo")).toBeNull())
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/campaigns/c1/npcs", expect.anything()))
    expect(screen.queryByDisplayValue("Rascunho delegado")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText("Editar NPC")).toBeNull()
    expect(screen.getByText("Ilha")).toBeInTheDocument()
    expect(router.replace).not.toHaveBeenCalled()
})

it("revalida a permissão na reconexão e oculta o lobby mesmo sem aviso de remoção", async () => {
    available = true
    api.get.mockResolvedValue(ok({ ...campaign, me: player }))
    renderWithQueryClient(<CampaignPage campaignId="c1" />)
    await screen.findByText("Ilha")
    api.get.mockRejectedValue({ isAxiosError: true, response: { status: 403 } })
    act(() => { channels.get(campaignsUserChannel("u1"))!.emit("pusher:subscription_succeeded") })
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/campanhas"))
    expect(screen.queryByText("Ilha")).toBeNull()
})

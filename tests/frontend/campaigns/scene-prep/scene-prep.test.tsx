/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import PlaceWindow from "@/features/campaigns/components/preparation/scene-prep/PlaceWindow"
import { CorrectMapDialog } from "@/features/campaigns/components/preparation/scene-prep/CorrectMapDialog"
import { CropForScene } from "@/features/campaigns/components/preparation/scene-prep/CropForScene"
import { PlacesDialog } from "@/features/campaigns/components/preparation/scene-prep/PlacesDialog"
import { usePlaceActions, usePlaces } from "@/features/campaigns/hooks/useCampaignScenePrep"
import { SceneActions } from "@/features/campaigns/components/shield/SceneActions"
import { useSceneOnTable } from "@/features/campaigns/components/shield/SceneOnTable"
import { ShieldProvider } from "@/features/campaigns/components/shield/shield-context"
import { initialGrid, type MapItem } from "@/features/campaigns/maps/schema"
import type { LinkedSceneDto, PlaceDto, PlaceRunDto, PlacesDto } from "@/features/campaigns/scene-prep/dto"
import { NO_EDIT, type ImageEdit } from "@/features/campaigns/scene-prep/schema"
import type { Campaign } from "@/features/campaigns/types"
import { emptyPlay } from "@/features/campaigns/play/rules"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const scenes = vi.hoisted(() => ({ save: vi.fn(), exposure: undefined as string | undefined, attic: undefined as string | undefined }))
const tableNow = vi.hoisted(() => () => ({
    items: [
        { id: "cena1", name: "Cripta", mapName: "Planta da cripta", mapVersionId: "v1", revision: 2, thumbnail: "/t", exposure: scenes.exposure, state: "ready", missing: [], pending: null, live: null },
        ...(scenes.attic ? [{ id: "cena2", name: "Sótão", mapName: scenes.attic, mapVersionId: scenes.attic, revision: 1, thumbnail: "/t", exposure: "master", state: "ready", missing: [], pending: null, live: null }] : []),
    ],
    broken: [],
    published: [],
    active: null,
    version: 3,
    selection: 1,
}))
const floorsNow = vi.hoisted(() => () => (scenes.attic ? [{ id: "casa", name: "Casa", floors: [{ sceneId: "cena1" }, { sceneId: "cena2" }] }] : []))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
// Os editores e o desenho do mapa têm os testes deles: aqui interessa como o lugar os abre.
vi.mock("@/features/campaigns/components/preparation/scene-prep/place-editors", () => ({ MapEditorHost: ({ id }: { id: string }) => <p>Editor do mapa {id}</p>, SceneEditorHost: ({ id }: { id: string }) => <p>Editor da cena {id}</p> }))
vi.mock("@/features/campaigns/components/preparation/scene-prep/ScenePreview", () => ({ ScenePreview: ({ scene }: { scene: { name: string } }) => <p>Prévia de {scene.name}</p> }))
vi.mock("@/features/campaigns/components/battlemaps/BattlemapWindow", () => ({
    default: ({ sceneId, onSaved, close }: { sceneId?: string; onSaved?: (map: { mapId: string; versionId: string; name: string }) => void; close: () => void }) => (
        <button
            data-scene={sceneId}
            onClick={() => {
                onSaved?.({ mapId: "novo", versionId: "novo-1", name: "Mapa gerado" })
                close()
            }}
        >
            Salvar mapa gerado
        </button>
    ),
}))
vi.mock("@/features/campaigns/hooks/useCampaignScenes", () => ({
    useCampaignScenes: () => ({ list: { data: tableNow(), refetch: async () => ({ data: tableNow() }) }, save: scenes.save, busy: false, locked: false, isCurrent: () => true }),
}))
vi.mock("@/features/campaigns/hooks/useCampaignPlaces", () => ({ useCampaignPlaces: () => ({ items: floorsNow(), refetch: async () => ({ data: floorsNow() }), ready: true, failed: false }) }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (error: string, code: string, status = 409) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const [S, CRYPT, TOWER] = ["Noite 1", "Cripta", "Torre"].map(P) as [string, string, string]
const base = "/campaigns/c1/scene-prep"
const book = { source: "material" as const, id: "livro", version: 2, page: 12 }

const step = { state: "idle" as const, failure: null }
const run = (over: Partial<PlaceRunDto> = {}): PlaceRunDto => ({ revision: 4, running: false, kind: null, name: "", source: null, edit: null, origin: { ...step, candidates: [] }, image: { ...step, map: null, asset: null }, review: { ...step, findings: [], confirmedAt: null }, inspection: null, scene: step, ...over })
const place = (id: string, title: string, over: Partial<PlaceDto> = {}): PlaceDto => ({ id, sessionId: S, title, summary: "", played: false, sceneId: null, imageId: null, linked: null, run: null, ...over })
const map = { id: "mapa1", name: "Planta", versionId: "v1", replacedBy: null, version: 1, revision: 1, width: 400, height: 200, image: "/planta", thumbnail: "/planta-p", calibrated: false, exposure: null, archived: false }
const chosen = (over: Partial<PlaceRunDto> = {}) => run({ kind: "map", name: "Planta", source: book, edit: NO_EDIT, origin: { state: "done", failure: null, candidates: [] }, image: { state: "done", failure: null, map, asset: null }, ...over })
const linked: LinkedSceneDto = { id: "cena1", name: "Cripta", revision: 1, mapId: "mapa1", mapVersionId: "v1", live: false, walls: 3, doors: 1, width: 400, height: 200 }

let dto: PlacesDto
let rejects: Error[]
let queryClient: QueryClient
const setPlace = (over: Partial<PlaceDto>) => (dto = { ...dto, places: dto.places.map((row) => (row.id === CRYPT ? { ...row, ...over } : row)) })
const sent = (end: string) => http.post.mock.calls.filter(([url]) => url === `${base}/${end}`).map(([, body]) => body)

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    scenes.exposure = undefined
    scenes.attic = undefined
    dto = { campaignId: "c1", planRevision: 7, canEdit: true, ai: { available: true, reason: null }, places: [place(CRYPT, "Cripta"), place(TOWER, "Torre")] }
    http.get.mockImplementation(async (url: string) => {
        if (url === `${base}/sessions/${S}`) return ok(dto)
        if (url === "/campaigns/c1/session-prep") return ok({ campaignId: "c1", canEdit: true, sessions: [{ id: S, title: "Noite 1", lived: false, scenes: 2 }] })
        return ok([])
    })
    http.post.mockImplementation(async (url: string) => {
        if (url === `${base}/estimate`) return ok({ scenes: 2, eachUsd: 0.02, totalUsd: 0.04, model: "olho" })
        const error = rejects.shift()
        if (error) throw error
        if (url === `${base}/exposure`) return ok({ exposure: "master", shown: true })
        return ok({ mapId: "mapa1", versionId: "v2", calibrated: true, scenes: 1 })
    })
})
const open = async (props: Partial<React.ComponentProps<typeof PlaceWindow>> = {}) => {
    const close = vi.fn()
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
    render(
        <QueryClientProvider client={queryClient}>
            <PlaceWindow campaign={campaign} sessionId={S} sceneId={CRYPT} close={close} {...props} />
        </QueryClientProvider>,
    )
    await screen.findByTestId("place-window")
    return close
}
const loadImage = async () => fireEvent.load(await screen.findByRole("img", { name: /^Original de|^Planta/ }))
/** O conteúdo da etapa entra depois de a anterior sair. */
const tab = async (name: string) => {
    fireEvent.click(screen.getByRole("tab", { name }))
    await screen.findByRole("tabpanel", { name })
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement

describe("Preparar lugar", () => {
    it("abre em Origem, busca sem custo e leva a imagem escolhida para o recorte", async () => {
        await open()
        fireEvent.click(button("Buscar imagens"))
        await waitFor(() => expect(sent("start")).toEqual([{ sessionId: S, scenes: [CRYPT], limitUsd: null }]))
    })
    it("mostra os achados na ordem recebida, com origem e motivo, e salva o recorte em pixels", async () => {
        const row = (source: PlaceRunDto["source"], name: string) => ({ key: name, source: source!, name, detail: "", reason: "Cita cripta", map: true, exposure: null, score: 1 })
        setPlace({ run: run({ origin: { state: "waiting", failure: null, candidates: [row({ source: "map", id: "m", versionId: "v" }, "Mapa da cripta"), row(book, "A maldição")] as PlaceRunDto["origin"]["candidates"] } }) })
        await open()
        const found = within(screen.getByRole("list", { name: "Imagens encontradas" })).getAllByRole("listitem")
        expect(found.map((item) => item.textContent)).toEqual([expect.stringContaining("Mapa da campanha"), expect.stringContaining("Material")])
        fireEvent.click(button("Usar A maldição"))
        const image = await screen.findByRole("img", { name: "Original de A maldição" })
        Object.defineProperties(image, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 } })
        fireEvent.load(image)
        const width = screen.getByLabelText("Largura (px)")
        fireEvent.change(width, { target: { value: "200" } })
        fireEvent.blur(width)
        fireEvent.click(button("Salvar imagem"))
        await waitFor(() => expect(sent(`${CRYPT}/choose`)).toEqual([{ kind: "map", source: book, name: "A maldição", edit: { rotation: 0, covers: [], area: { x: 0, y: 0, w: 0.5, h: 1 } } }]))
    })
    it("não deixa perder o recorte ao trocar de etapa sem perguntar", async () => {
        setPlace({ run: chosen() })
        await open()
        await tab("Imagem")
        await loadImage()
        fireEvent.click(button("Girar 90°"))
        fireEvent.click(screen.getByRole("tab", { name: "Jogadores" }))
        expect(screen.getByTestId("image-cropper")).toBeTruthy()
        expect(await screen.findByRole("alertdialog")).toBeTruthy()
    })
    it("a sugestão da IA não decide: sem escolha não confirma, e cobrir volta para a imagem", async () => {
        const findings = [{ kind: "secret-door" as const, text: "Porta secreta", area: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 } }]
        setPlace({ run: chosen({ inspection: { state: "done", failure: null, key: "material:livro:2:12", area: null, findings, grid: false, limitUsd: 1 } }) })
        await open()
        await tab("Jogadores")
        expect(screen.getByText(/vai inteiro para o jogador/)).toBeTruthy()
        expect(screen.getByText("Porta secreta")).toBeTruthy()
        expect(button("Confirmar conferência").disabled).toBe(true)
        fireEvent.click(button("Cobrir Porta secreta"))
        await loadImage()
        expect(screen.getAllByTestId("image-cover")).toHaveLength(1)
        fireEvent.click(button("Salvar imagem"))
        await waitFor(() => expect(sent(`${CRYPT}/choose`)[0]).toMatchObject({ edit: { covers: [{ area: findings[0]!.area, mode: "fill" }] } }))
    })
    it("o que já foi coberto ou ficou fora do recorte não oferece cobrir de novo", async () => {
        const at = (text: string, x: number, y: number) => ({ kind: "label" as const, text, area: { x, y, w: 0.1, h: 0.1 } })
        // Giro de 90°: o canto de cima à esquerda vai para cima à direita.
        const edit: ImageEdit = { rotation: 90, area: { x: 0.5, y: 0, w: 0.5, h: 1 }, covers: [{ area: { x: 0.85, y: 0, w: 0.15, h: 0.15 }, mode: "fill" }] }
        setPlace({ run: chosen({ edit, inspection: { state: "done", failure: null, key: "material:livro:2:12", area: null, findings: [at("Sala 1", 0, 0), at("Sala 2", 0.8, 0.8), at("Sala 3", 0.4, 0.2)], grid: false, limitUsd: 1 } }) })
        await open()
        await tab("Jogadores")
        const row = (text: string) => within(screen.getByText(text).closest("li")!)
        expect(row("Sala 1").getByText("Coberto")).toBeTruthy()
        expect(row("Sala 2").getByText("Fora do recorte")).toBeTruthy()
        expect(screen.getAllByRole("button", { name: /^Cobrir/ }).map((node) => node.getAttribute("aria-label"))).toEqual(["Cobrir Sala 3"])
    })
    it("confirma quem pode ver com o que o mestre anotou", async () => {
        setPlace({ run: chosen() })
        await open()
        await tab("Jogadores")
        fireEvent.change(screen.getByLabelText("O que está impresso"), { target: { value: "Sala 4" } })
        fireEvent.click(button("Anotar"))
        fireEvent.click(screen.getByRole("radio", { name: "Só mestre" }))
        fireEvent.click(button("Confirmar conferência"))
        await waitFor(() => expect(sent(`${CRYPT}/review`)).toEqual([{ exposure: "master", findings: [{ kind: "label", text: "Sala 4", area: null }] }]))
    })
    it("só liga depois de conferir e calibrar, e trocar outra cena pede confirmação", async () => {
        setPlace({ run: chosen() })
        await open()
        await tab("Conferir")
        expect(screen.queryByRole("button", { name: /Criar cena/ })).toBeNull()
        expect(within(screen.getByRole("list", { name: "O que falta" })).getAllByRole("button")).toHaveLength(2)
    })
    it("trocar a cena que o roteiro já usa pede confirmação", async () => {
        setPlace({ sceneId: "outra", linked: { ...linked, id: "outra", name: "Outra cena", mapId: "mapa9", mapVersionId: "v9" }, run: chosen({ image: { state: "done", failure: null, map: { ...map, calibrated: true, exposure: "players" }, asset: null }, review: { state: "done", failure: null, findings: [], confirmedAt: "2026-12-23T10:00:00Z" } }) })
        await open()
        await tab("Conferir")
        rejects = [refused("O roteiro já usa “Outra cena”.", "SCENE_LINKED")]
        fireEvent.click(button("Criar cena e ligar ao roteiro"))
        const yes = await screen.findByRole("button", { name: "Criar outra e trocar" })
        // Outra aba liga a cena B enquanto a pergunta sobre a A está aberta.
        dto = { ...dto, planRevision: 8 }
        setPlace({ sceneId: "b", linked: { ...linked, id: "b", name: "Cena B" }, run: { ...dto.places[0]!.run!, revision: 9 } })
        await act(async () => void (await queryClient.refetchQueries()))
        rejects = [refused("O roteiro mudou em outra janela.", "REVISION_CONFLICT")]
        fireEvent.click(yes)
        await waitFor(() => expect(sent(`${CRYPT}/link`)).toHaveLength(2))
        const seen = { sceneId: "outra", planRevision: 7 }
        expect(sent(`${CRYPT}/link`)).toEqual([{ name: "Cripta", replace: false, confirmed: false, seen }, { name: "Cripta", replace: true, confirmed: false, seen }])
        expect(http.post.mock.calls.filter(([url]) => String(url).endsWith("/link")).map(([, , config]) => config.headers["If-Match"])).toEqual([4, 4])
        await waitFor(() => expect(screen.queryByRole("button", { name: "Criar outra e trocar" })).toBeNull())
    })
    it("o mapa que ganhou outra imagem pede uma nova escolha antes de ligar", async () => {
        setPlace({ run: chosen({ image: { state: "done", failure: null, map: { ...map, calibrated: true, exposure: "players", replacedBy: "v2" }, asset: null } }) })
        await open()
        expect(screen.getByText("O mapa ganhou outra imagem")).toBeTruthy()
        await tab("Conferir")
        expect(screen.queryByRole("button", { name: /Criar cena/ })).toBeNull()
        fireEvent.click(button("Escolha de novo a imagem do mapa"))
        fireEvent.click(await screen.findByRole("button", { name: "Usar a imagem atual" }))
        const image = await screen.findByRole("img", { name: /^Original de/ })
        expect(image.getAttribute("src")).toContain("versionId=v2")
    })
    it("reaproveita os editores de mapa e de cena", async () => {
        setPlace({ linked, run: chosen({ image: { state: "done", failure: null, map: { ...map, calibrated: true, exposure: "players" }, asset: null } }) })
        await open()
        await tab("Mapa")
        fireEvent.click(button("Paredes, portas e luz"))
        expect(screen.getByText("Editor da cena cena1")).toBeTruthy()
        fireEvent.click(button("Grade e escala"))
        expect(screen.getByText("Editor do mapa mapa1")).toBeTruthy()
    })
    it("o mapa criado com Battlemaps vira a imagem escolhida", async () => {
        await open()
        fireEvent.click(button("Criar com Battlemaps"))
        const save = await screen.findByRole("button", { name: "Salvar mapa gerado" })
        // A descrição do lugar é a desta cena.
        expect(save.dataset.scene).toBe(CRYPT)
        fireEvent.click(save)
        expect(await screen.findByRole("img", { name: "Original de Mapa gerado" })).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })
    it("mostra a falha da parte e refaz só ela", async () => {
        setPlace({ run: chosen({ image: { state: "failed", failure: "O armazenamento não respondeu. Tente de novo.", map: null, asset: null } }) })
        await open()
        expect(screen.getAllByText(/armazenamento não respondeu/).length).toBeGreaterThan(0)
        fireEvent.click(button("Tentar de novo"))
        await waitFor(() => expect(sent(`${CRYPT}/retry`)).toHaveLength(1))
    })
    it("a cena que já aconteceu é só consulta", async () => {
        setPlace({ played: true, run: chosen() })
        await open()
        expect(screen.getByText(/já aconteceu/)).toBeTruthy()
        await tab("Origem")
        expect(button("Buscar de novo").disabled).toBe(true)
    })
    it("mostra o erro da leitura com nova tentativa", async () => {
        http.get.mockRejectedValue(refused("Fora do ar.", "INTERNAL", 500))
        renderWithQueryClient(<PlaceWindow campaign={campaign} sessionId={S} sceneId={CRYPT} close={vi.fn()} />)
        expect(await screen.findByText("Não foi possível abrir o lugar.")).toBeTruthy()
    })
})

describe("recorte pelo teclado", () => {
    it("setas movem e Shift com setas muda o tamanho da cobertura", async () => {
        await open({ initial: { source: book, name: "Página 12", map: true } })
        await loadImage()
        fireEvent.click(screen.getByRole("radio", { name: /Cobrir/ }))
        fireEvent.click(button("Nova cobertura"))
        const surface = screen.getByTestId("image-cropper")
        const before = screen.getByTestId("image-cover").getAttribute("style")
        fireEvent.keyDown(surface, { key: "ArrowRight" })
        const moved = screen.getByTestId("image-cover").getAttribute("style")
        fireEvent.keyDown(surface, { key: "ArrowDown", shiftKey: true })
        expect(new Set([before, moved, screen.getByTestId("image-cover").getAttribute("style")]).size).toBe(3)
    })
})

function Batch({ onOpen = vi.fn() }: { onOpen?: (id: string) => void }) {
    const places = usePlaces("c1", S)
    const actions = usePlaceActions("c1")
    return places.data ? <PlacesDialog sessionId={S} dto={places.data} editable actions={actions} onOpen={onOpen} onClose={vi.fn()} /> : null
}
describe("lugares da sessão", () => {
    it("prepara as cenas marcadas sem IA por padrão", async () => {
        renderWithQueryClient(<Batch />)
        fireEvent.click(await screen.findByRole("checkbox", { name: "Incluir “Torre”" }))
        fireEvent.click(button("Buscar imagens (1)"))
        await waitFor(() => expect(sent("start")).toEqual([{ sessionId: S, scenes: [CRYPT], limitUsd: null }]))
        expect(sent("estimate")).toHaveLength(0)
    })
    it("com IA, mostra o custo antes e recusa teto inválido", async () => {
        renderWithQueryClient(<Batch />)
        fireEvent.click(await screen.findByRole("checkbox", { name: /Conferir com IA/ }))
        expect(await screen.findByText(/Custo estimado/)).toBeTruthy()
        const ceiling = screen.getByLabelText("Teto de custo (US$)")
        fireEvent.change(ceiling, { target: { value: "99" } })
        expect(button(/Autorizar e preparar/).disabled).toBe(true)
        fireEvent.change(ceiling, { target: { value: "0,10" } })
        fireEvent.click(button(/Autorizar e preparar/))
        await waitFor(() => expect(sent("start")).toEqual([{ sessionId: S, scenes: [CRYPT, TOWER], limitUsd: 0.1 }]))
    })
})

describe("corrigir um mapa pronto", () => {
    const item = { id: "mapa1", versionId: "v1", name: "Planta", exposure: null, grid: initialGrid, image: "/planta" } as unknown as MapItem
    it("cobrir leva junto as cenas escolhidas", async () => {
        const get = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url.includes("/maps/") ? ok([{ id: "cena1", name: "Cripta" }, { id: "cena2", name: "Sótão" }]) : get(url)))
        const close = vi.fn()
        renderWithQueryClient(<CorrectMapDialog campaignId="c1" map={item} onClose={close} />)
        await loadImage()
        fireEvent.click(screen.getByRole("radio", { name: /Cobrir/ }))
        fireEvent.click(button("Nova cobertura"))
        fireEvent.click(await screen.findByRole("checkbox", { name: "Sótão" }))
        await waitFor(() => expect(button("Salvar imagem corrigida").disabled).toBe(false))
        fireEvent.click(button("Salvar imagem corrigida"))
        await waitFor(() => expect(close).toHaveBeenCalled())
        const [, body] = http.post.mock.calls.at(-1)!
        expect(body).toMatchObject({ versionId: "v1", scenes: ["cena1"], edit: { covers: [{ mode: "fill" }] } })
    })
    it("marcar “Só mestre” no que já está na mesa avisa que ainda aparece", async () => {
        renderWithQueryClient(<CorrectMapDialog campaignId="c1" map={item} onClose={vi.fn()} />)
        expect(button("Salvar quem pode ver").disabled).toBe(true)
        fireEvent.click(screen.getByRole("radio", { name: "Só mestre" }))
        fireEvent.click(button("Salvar quem pode ver"))
        await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("já veem este mapa")))
        expect(sent("exposure")).toEqual([{ target: "map", id: "mapa1", versionId: "v1", exposure: "master" }])
    })
})

describe("recortar pelo material", () => {
    it("pergunta a cena e abre o lugar com a página", async () => {
        renderWithQueryClient(<CropForScene campaign={campaign} session={null} picked={{ source: book, name: "A maldição, página 12", map: true }} onClose={vi.fn()} />)
        fireEvent.click(await screen.findByRole("button", { name: "Recortar para Cripta" }))
        expect(await screen.findByRole("img", { name: "Original de A maldição, página 12" })).toBeTruthy()
    })
})

describe("ativar um mapa “Só mestre”", () => {
    const scene = { id: CRYPT, title: "Cripta", sceneId: "cena1", imageId: null, link: "linked" }
    const shield = { campaign, paused: false, unsent: false, running: false, play: null, state: emptyPlay(), script: { session: { id: S }, scenes: [scene], blocks: [] }, openScript: vi.fn(), openScenes: vi.fn(), send: vi.fn() }
    const url = "/campaigns/c1/scenes/cena1/activate"
    const activations = () => http.post.mock.calls.filter(([path]) => path === url).map(([, , config]) => config.headers as Record<string, unknown>)
    function Host() {
        return <SceneActions scene={scene as never} table={useSceneOnTable(scene as never)} />
    }
    const show = async () => {
        renderWithQueryClient(<ShieldProvider value={shield as never}><Host /></ShieldProvider>)
        fireEvent.click(await screen.findByRole("button", { name: /Mostrar este mapa/ }))
        return within(await screen.findByRole("alertdialog"))
    }
    const go = (dialog: { getByRole: typeof screen.getByRole }) => dialog.getByRole("button", { name: "Ativar cena" }) as HTMLButtonElement
    it("pede a confirmação, e voltar não envia nada", async () => {
        scenes.exposure = "master"
        const dialog = await show()
        expect(go(dialog).disabled).toBe(true)
        fireEvent.click(dialog.getByRole("button", { name: "Voltar" }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(activations()).toEqual([])
    })
    it("um andar trocado com a janela aberta pede outra confirmação, com o que há agora", async () => {
        scenes.exposure = "master"
        scenes.attic = "Sótão claro"
        const dialog = await show()
        fireEvent.click(dialog.getByRole("checkbox", { name: /mesmo assim/ }))
        // A lista muda por baixo: a janela continua mostrando, e confirmando, o que mostrou ao abrir.
        scenes.attic = "Sótão secreto"
        http.post.mockRejectedValueOnce(refused("O que vai para a mesa mudou.", "PUBLICATION_CHANGED"))
        await act(async () => void fireEvent.click(go(dialog)))
        await screen.findByText(/“Sótão secreto”/)
        const again = within(screen.getByRole("alertdialog"))
        expect(again.getByRole("alert").textContent).toContain("mudou")
        expect(go(again).disabled).toBe(true)
        fireEvent.click(again.getByRole("checkbox", { name: /mesmo assim/ }))
        http.post.mockResolvedValueOnce(ok(null))
        await act(async () => void fireEvent.click(go(again)))
        const [first, second] = activations()
        expect(first).toMatchObject({ "X-Confirm-Exposure": "true", "X-Table-Version": 3, "If-Match": 2 })
        expect(first!["X-Publication"]).toContain("cena2:Sótão claro:master")
        expect(second!["X-Publication"]).toContain("cena2:Sótão secreto:master")
        expect(second!["X-Operation"]).not.toBe(first!["X-Operation"])
    })
})

/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../test-utils"
import { WALL_REVIEW_STALE, type WallGroup, type WallReviewDto } from "@/features/campaigns/barriers/review"
import { WallReview } from "@/features/campaigns/components/barriers/WallReview"
import type { Campaign } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
afterEach(cleanup)

const path = "/campaigns/c/scenes/s/wall-review"
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status: 409, data: { success: false, error, code } } })
const groups: WallGroup[] = [
    { name: "Celeiro leste", reason: "Telhado de palha.", to: "clear", walls: [{ id: "a" }, { id: "b" }, { id: "p", check: "door" }] },
    { name: "Muro do norte", reason: "Muro alto.", to: "solid", walls: [{ id: "m", check: "doubt" }] },
]
const proposal = (over: object = {}) => ({ id: "r1", groups, stale: false, onTable: false, ...over })
let dto: WallReviewDto
beforeEach(() => {
    vi.clearAllMocks()
    dto = { sceneId: "s", blocked: null, running: null, failure: null, proposal: null }
    http.get.mockImplementation(async () => ok(dto))
    http.post.mockImplementation(async () => ok(dto))
})
async function open(ready: string | RegExp) {
    const mark = vi.fn(),
        saved = vi.fn()
    const campaign = { id: "c", accessVersion: 3, me: { userId: "u" } } as unknown as Campaign
    let client: QueryClient | undefined
    const Probe = () => {
        client = useQueryClient()
        return null
    }
    renderWithQueryClient(<><Probe /><WallReview target={{ campaign, sceneId: "s", saved }} stamp="1" disabled={false} mark={mark} /></>)
    await screen.findByText(ready)
    /** Outra janela mudou a revisão: o aviso faz esta reler. */
    return { mark, saved, reread: () => client!.invalidateQueries() }
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
/** Confere o que o diálogo diz e confirma. */
function confirmApply(text: string) {
    const dialog = screen.getByRole("alertdialog")
    expect(dialog.textContent).toContain(text)
    fireEvent.click(within(dialog).getByRole("button", { name: "Aplicar" }))
}
const marked = (mark: ReturnType<typeof vi.fn>) => [...((mark.mock.calls.at(-1)![0] as Set<string> | undefined) ?? [])]

it("pede a revisão, acompanha e para a que está na tela", async () => {
    await open("Revisar paredes com IA")
    http.post.mockImplementation(async () => ok((dto = { ...dto, running: "op-1" })))
    fireEvent.click(button("Revisar paredes com IA"))
    await screen.findByText(/Revisando as paredes/)
    http.post.mockImplementation(async () => ok((dto = { ...dto, running: null, failure: "A revisão foi parada." })))
    fireEvent.click(button("Parar"))
    expect((await screen.findByRole("alert")).textContent).toContain("A revisão foi parada.")
    expect(http.post.mock.calls.map(([url]) => url)).toEqual([`${path}/start`, `${path}/stop`])
    expect(http.post.mock.calls[1]![2].headers["X-Operation"]).toBe("op-1")
})
it("sem modelo ou sem paredes, o botão fica desligado com o motivo", async () => {
    dto.blocked = "Esta cena não tem paredes para revisar."
    await open(dto.blocked)
    expect(button("Revisar paredes com IA").disabled).toBe(true)
})
it("marca só o que não pede conferência, destaca no mapa e aplica a escolha", async () => {
    dto.proposal = proposal()
    const { mark, saved } = await open("Celeiro leste · 2 trechos")
    expect(screen.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([true, false, false])
    expect(screen.getByText("Conferir: há uma porta neste trecho.")).toBeTruthy()
    expect(marked(mark)).toEqual(["a", "b"])
    fireEvent.click(button("Destacar Muro do norte no mapa"))
    expect(marked(mark)).toEqual(["m"])
    fireEvent.click(button("Destacar Muro do norte no mapa"))
    // Na própria caixinha, que é o desenho ao lado do campo.
    fireEvent.click(screen.getAllByRole("checkbox")[2]!.nextElementSibling!)
    expect(marked(mark)).toEqual(["a", "b", "m"])
    http.post.mockImplementation(async () => ok({ ...(dto = { ...dto, proposal: null }), sceneRevision: 8 }))
    fireEvent.click(button("Aplicar selecionadas (3)"))
    confirmApply("vale na próxima ativação")
    await screen.findByText("Revisar paredes com IA")
    expect(http.post).toHaveBeenCalledWith(`${path}/apply`, { review: "r1", walls: ["a", "b", "m"], onTable: false }, { headers: expect.objectContaining({ "X-Access-Version": 3 }) })
    expect(saved).toHaveBeenCalledWith(7, 8)
    expect(marked(mark)).toEqual([])
})
it("na cena da mesa, só aplica depois de confirmar", async () => {
    dto.proposal = proposal({ onTable: true })
    const { saved } = await open("Celeiro leste · 2 trechos")
    fireEvent.click(button("Selecionar todas"))
    fireEvent.click(button("Aplicar selecionadas (4)"))
    const dialog = screen.getByRole("alertdialog")
    expect(dialog.textContent).toContain("o grupo vê a diferença na hora")
    expect(http.post).not.toHaveBeenCalled()
    http.post.mockImplementation(async () => ok((dto = { ...dto, proposal: null })))
    fireEvent.click(within(dialog).getByRole("button", { name: "Aplicar" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(http.post.mock.calls[0]![1]).toMatchObject({ onTable: true, walls: ["a", "b", "p", "m"] })
    expect(saved).not.toHaveBeenCalled()
})
it("na preparação, cancelar a confirmação não grava nada", async () => {
    dto.proposal = proposal()
    await open("Celeiro leste · 2 trechos")
    fireEvent.click(button("Aplicar selecionadas (2)"))
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Voltar" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(http.post).not.toHaveBeenCalled()
    expect(button("Aplicar selecionadas (2)").disabled).toBe(false)
})
it.each([
    ["outra proposta com a mesma contagem", { id: "r2", groups: [{ ...groups[0]!, name: "Cervejaria", walls: [{ id: "x" }, { id: "y" }, { id: "m", check: "door" as const }] }] }, "Cervejaria · 2 trechos"],
    ["a mesma proposta, com a cena agora na mesa", { onTable: true }, "Celeiro leste · 2 trechos"],
])("%s fecha a confirmação aberta sem aplicar", async (_, change, ready) => {
    dto.proposal = proposal()
    const { reread } = await open("Celeiro leste · 2 trechos")
    // Escolha do mestre na proposta antiga: não pode passar para um trecho da nova.
    fireEvent.click(screen.getAllByRole("checkbox")[2]!)
    fireEvent.click(button("Aplicar selecionadas (3)"))
    expect(screen.getByRole("alertdialog")).toBeTruthy()
    dto = { ...dto, proposal: proposal(change) }
    await reread()
    await screen.findByText(/mudou antes da confirmação/)
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByText(ready)).toBeTruthy()
    expect(http.post).not.toHaveBeenCalled()
    if (!("id" in change)) return
    fireEvent.click(button("Aplicar selecionadas (2)"))
    confirmApply("2 trechos")
    await waitFor(() => expect(http.post).toHaveBeenCalledOnce())
    expect(http.post.mock.calls[0]![1]).toEqual({ review: "r2", walls: ["x", "y"], onTable: false })
})
it("proposta desatualizada não se aplica e oferece revisar de novo", async () => {
    dto.proposal = proposal()
    const { mark } = await open("Celeiro leste · 2 trechos")
    http.post.mockImplementation(async () => {
        dto = { ...dto, proposal: proposal({ stale: true }) }
        throw refused("As paredes mudaram.", WALL_REVIEW_STALE)
    })
    fireEvent.click(button(/^Aplicar selecionadas/))
    confirmApply("2 trechos")
    await screen.findByText(/não pode mais ser aplicada/)
    expect(screen.queryByText(/^Aplicar selecionadas/)).toBeNull()
    expect(button("Revisar de novo").disabled).toBe(false)
    expect(marked(mark)).toEqual([])
})
it("sem resposta, repetir usa a mesma operação; recusado, é um novo pedido", async () => {
    await open("Revisar paredes com IA")
    http.post.mockRejectedValueOnce(Object.assign(new Error("sem rede"), { isAxiosError: true }))
    http.post.mockRejectedValueOnce(refused("As paredes já estão em revisão.", "WALL_REVIEW_RUNNING"))
    http.post.mockRejectedValueOnce(refused("As paredes já estão em revisão.", "WALL_REVIEW_RUNNING"))
    for (let n = 1; n <= 3; n++) {
        fireEvent.click(button("Revisar paredes com IA"))
        await waitFor(() => expect(http.post).toHaveBeenCalledTimes(n))
        await waitFor(() => expect(button("Revisar paredes com IA").disabled).toBe(false))
    }
    const [first, second, third] = http.post.mock.calls.map(([, , { headers }]) => headers["X-Operation"])
    expect(second).toBe(first)
    expect(third).not.toBe(first)
})
it("nenhuma mudança sugerida", async () => {
    dto.proposal = proposal({ groups: [] })
    await open(/Nenhuma mudança sugerida/)
    expect(button("Revisar de novo")).toBeTruthy()
})

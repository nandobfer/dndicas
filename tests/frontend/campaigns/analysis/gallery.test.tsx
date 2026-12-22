/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { AnalysisGallery } from "@/features/campaigns/components/analysis/AnalysisGallery"
import type { AnalysisItem, AnalysisStage, SessionAnalysis } from "@/features/campaigns/analysis/types"
import type { Campaign } from "@/features/campaigns/types"

const state = vi.hoisted(() => ({ send: vi.fn(), options: {} as Record<string, unknown> }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({
    useAnalysisImage: () => ({ pending: false, send: state.send }),
    useSceneOptions: () => state.options,
    analysisImageUrl: (_c: unknown, rid: string, item: string, asset: string, thumbnail?: boolean) => `/img/${rid}/${item}/${asset}${thumbnail ? "?t" : ""}`,
}))
vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("@/features/campaigns/components/journal/AttachmentPicker", () => ({
    AttachmentPicker: ({ onChange }: { onChange: (ids: string[]) => void }) => (
        <button type="button" onClick={() => onChange(["x", "y"])}>
            escolher
        </button>
    ),
}))

const c = { id: "c", status: "active", me: { id: "m", userId: "u", role: "owner" } } as unknown as Campaign
const review = { status: "pending" as const, revision: 4, alerts: [], visibility: { mode: "master" as const, memberIds: [] }, machine: null }
const item = (over: Partial<AnalysisItem> = {}): AnalysisItem => ({ id: "h1", group: "highlight", section: "scene", nature: "ocorreu", content: { title: "A ponte", text: "A ponte desaba" }, evidence: [], review, ...over })
const show = (items: AnalysisItem[], stage?: Partial<AnalysisStage>, editable = true) =>
    render(
        <AnalysisGallery
            c={c}
            analysis={{ recordingId: "s", startedAt: 0, owner: true, status: "review", published: 0, items, stages: stage ? [{ key: "image:h1", state: "pending", retrying: false, attempts: 0, ...stage }] : [] } as SessionAnalysis}
            items={items}
            editable={editable}
        />,
    )

beforeEach(() => {
    state.send.mockReset()
    state.options = {
        loading: false,
        error: false,
        references: [
            { id: "character:1", name: "Garrick", kind: "character" },
            { id: "npc:2", name: "Duque Varn", kind: "npc" },
        ],
        generator: { available: true, references: true, ratios: ["1:1", "16:9"], remaining: 4 },
    }
})

describe("galeria do mestre", () => {
    it("pede outra ilustração com a descrição, as referências e a proporção escolhidas", () => {
        const scene = { description: "Garrick salta", references: ["character:1", "npc:apagado"], ratio: "16:9" as const }
        show([item({ image: { assetId: "a1" }, scene })])
        expect(screen.getByRole("button", { name: "Ampliar: A ponte" }).querySelector("img")!.getAttribute("src")).toBe("/img/s/h1/a1?t")
        fireEvent.click(screen.getByRole("button", { name: "Gerar outra" }))
        fireEvent.change(screen.getByLabelText("Descrição da cena"), { target: { value: " Garrick cai " } })
        fireEvent.click(screen.getByLabelText(/Duque Varn/))
        fireEvent.click(screen.getByRole("button", { name: "Gerar ilustração" }))
        expect(state.send).toHaveBeenCalledWith(expect.objectContaining({ id: "h1" }), { kind: "generate", description: "Garrick cai", references: ["character:1", "npc:2"], ratio: "16:9" }, expect.any(Function))
    })

    it("modelo sem referências nem a proporção anterior manda só o que ele aceita", () => {
        state.options.generator = { available: true, references: false, ratios: ["1:1"], remaining: 0 }
        show([item({ scene: { description: "Cena", references: ["character:1"], ratio: "16:9" } })])
        fireEvent.click(screen.getByRole("button", { name: "Gerar imagem" }))
        expect(screen.getByText(/Cota esgotada/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Gerar ilustração" }))
        expect(state.send.mock.calls[0]![1]).toEqual({ kind: "generate", description: "Cena", references: [], ratio: "1:1" })
    })

    it("mostra o motivo da falha, repete com um clique e aceita uma imagem da biblioteca", () => {
        show([item()], { state: "failed", code: "dispatched" })
        expect(screen.getByRole("status").textContent).toBe("A geração falhou depois do envio ao provedor")
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
        expect(state.send).toHaveBeenLastCalledWith(expect.anything(), { kind: "retry" })
        fireEvent.click(screen.getByRole("button", { name: "Escolher da biblioteca" }))
        fireEvent.click(screen.getByRole("button", { name: "escolher" }))
        fireEvent.click(screen.getByRole("button", { name: "Usar esta imagem" }))
        expect(state.send).toHaveBeenLastCalledWith(expect.anything(), { kind: "library", assetId: "y" }, expect.any(Function))
    })

    it("em andamento, não deixa pedir outra; aguardando cota, deixa", () => {
        const { unmount } = show([item()], {})
        expect(screen.getByRole("status").textContent).toBe("Gerando ilustração…")
        expect(screen.getByRole("button", { name: "Gerar imagem" })).toHaveProperty("disabled", true)
        unmount()
        show([item()], { code: "quota", next: 1000 })
        expect(screen.getByRole("status").textContent).toContain("Aguardando cota de imagens")
        expect(screen.getByRole("button", { name: "Gerar imagem" })).toHaveProperty("disabled", false)
    })
})

it("o jogador vê a ilustração e amplia, sem comandos", () => {
    show([item({ review: undefined, image: { assetId: "a1" } })], undefined, false)
    expect(screen.queryByRole("button", { name: /Gerar|biblioteca|Tentar/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Ampliar: A ponte" }))
    expect(screen.getByRole("img", { name: "A ponte" }).getAttribute("src")).toBe("/img/s/h1/a1")
})

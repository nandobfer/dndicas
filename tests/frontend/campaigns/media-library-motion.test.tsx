/** @vitest-environment happy-dom */
// Liga as animações do Framer Motion (em JS, sem `Element.prototype.animate`) só neste arquivo para observar o card em saída
// antes da remoção. O resto da suíte roda com `skipAnimations`.
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MotionGlobalConfig } from "framer-motion"
import Library from "@/features/campaigns/components/media/CampaignMediaLibrary"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"
import type { Material } from "@/features/campaigns/media/schema"

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("framer-motion", async (original) => ({
    ...(await original<typeof import("framer-motion")>()),
    useReducedMotion: () => motion.reduced,
}))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({ usePreparation: () => ({ rows: [] }) }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ presenceLabel: () => "Online" }))

const me: CampaignMember = { id: "m", userId: "master", role: "owner", name: "Mestre", primaryColor: "#ffffff", avatarUrl: null }
const campaign = { id: "c", name: "Ilha", status: "active", me, members: [me], accessVersion: 1, system: "dnd" } as Campaign
const castle: Material = { id: "file", name: "Castelo", origin: "upload", size: 50, revision: 1, mime: "image/png", createdAt: "" }
const forest: Material = { ...castle, id: "f", name: "Floresta" }

// O happy-dom não faz leiaute: cada card ocupa 200×200 e fica na coluna da sua posição entre os cards que continuam no
// fluxo. O card em saída do `popLayout` (marcado com `data-motion-pop-id`) sai do fluxo, então o seguinte sobe para a
// coluna dele, como no navegador.
const SIZE = 200
function column(el: Element) {
    let index = 0
    for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (prev.tagName === "ARTICLE" && !(prev as HTMLElement).dataset.motionPopId) index++
    }
    return index
}
function stubLayout() {
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (this.tagName !== "ARTICLE") return rect.call(this)
        const x = column(this) * SIZE
        return DOMRect.fromRect({ x, y: 0, width: SIZE, height: SIZE })
    })
    const computed = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
        const style = computed(el, pseudo)
        if (el.tagName !== "ARTICLE") return style
        return new Proxy(style, {
            get: (target, key) => (key === "width" || key === "height" ? `${SIZE}px` : Reflect.get(target, key, target)),
        })
    })
}

beforeEach(() => {
    MotionGlobalConfig.skipAnimations = false
    stubLayout()
    // O filtro remove o primeiro card (Floresta): o Castelo, que vinha depois, muda de coluna.
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => Response.json({ data: { items: url.includes("kind=image") ? [castle] : [forest, castle], more: false } })),
    )
})
afterEach(() => {
    MotionGlobalConfig.skipAnimations = true
    motion.reduced = false
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** Filtra a grade e devolve o card em saída e todas as transformações aplicadas ao card que ficou. */
async function filterOutForest() {
    render(<Library campaign={campaign} />)
    await screen.findByText("Floresta")
    const kept = screen.getByText("Castelo").closest("article")!
    expect(column(kept)).toBe(1)
    const transforms: string[] = []
    const observer = new MutationObserver(() => transforms.push(kept.style.transform))
    observer.observe(kept, { attributes: true, attributeFilter: ["style"] })
    fireEvent.click(screen.getByText("Imagens"))
    // O card que saiu do filtro continua no DOM animando a saída enquanto o restante já reflete o filtro.
    const leaving = await waitFor(() => {
        const el = screen.getByText("Floresta").closest("article")!
        expect(Number(el.style.opacity)).toBeLessThan(1)
        return el
    })
    const leavingTransform = leaving.style.transform
    await waitFor(() => expect(screen.queryByText("Floresta")).toBeNull())
    observer.disconnect()
    expect(screen.getByText("Castelo").closest("article")).toBe(kept)
    expect(column(kept)).toBe(0)
    return { leavingTransform, transforms }
}

it("anima a saída do card removido e o deslocamento do card que mudou de posição", async () => {
    const { leavingTransform, transforms } = await filterOutForest()
    expect(leavingTransform).toMatch(/scale/)
    // O Castelo parte da coluna antiga (200px à direita) e desliza até a nova.
    const shifts = transforms.map((t) => Number(/translate(?:3d|X)\(([-\d.]+)px/.exec(t)?.[1] ?? 0))
    expect(Math.max(...shifts)).toBeGreaterThan(SIZE / 2)
})

it("com movimento reduzido, os cards só esmaecem, sem escala nem deslocamento", async () => {
    motion.reduced = true
    const { leavingTransform, transforms } = await filterOutForest()
    expect(leavingTransform).not.toMatch(/scale|translate/)
    expect(transforms.filter((t) => /scale|translate/.test(t) && t !== "none")).toEqual([])
})

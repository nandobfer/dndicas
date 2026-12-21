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

beforeEach(() => {
    MotionGlobalConfig.skipAnimations = false
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => Response.json({ data: { items: url.includes("kind=image") ? [castle] : [castle, forest], more: false } })),
    )
})
afterEach(() => {
    MotionGlobalConfig.skipAnimations = true
    motion.reduced = false
    vi.unstubAllGlobals()
})

async function filterOutForest() {
    render(<Library campaign={campaign} />)
    await screen.findByText("Floresta")
    const kept = screen.getByText("Castelo").closest("article")
    fireEvent.click(screen.getByText("Imagens"))
    // O card que saiu do filtro continua no DOM animando a saída enquanto o restante já reflete o filtro.
    const leaving = await waitFor(() => {
        const el = screen.getByText("Floresta").closest("article")!
        expect(Number(el.style.opacity)).toBeLessThan(1)
        return el
    })
    return { kept, leaving }
}

it("anima a saída do card removido pelo filtro antes de retirá-lo da grade", async () => {
    const { kept, leaving } = await filterOutForest()
    expect(leaving.style.transform).toMatch(/scale/)
    await waitFor(() => expect(screen.queryByText("Floresta")).toBeNull())
    expect(screen.getByText("Castelo").closest("article")).toBe(kept)
})

it("com movimento reduzido, o card só esmaece, sem escala nem deslocamento", async () => {
    motion.reduced = true
    const { kept, leaving } = await filterOutForest()
    expect(leaving.style.transform).not.toMatch(/scale|translate/)
    expect(kept!.style.transform).not.toMatch(/scale|translate/)
    await waitFor(() => expect(screen.queryByText("Floresta")).toBeNull())
})

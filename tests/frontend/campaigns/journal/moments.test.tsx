/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { JournalEntryCard } from "@/features/campaigns/components/journal/JournalEntryCard"
import type { JournalEntryDto, JournalMomentsDto } from "@/features/campaigns/journal/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const day = (n: number) => new Date(2026, 11, n, 20).getTime()
const entry = (over: Partial<JournalEntryDto> = {}): JournalEntryDto => ({
    id: "e1", kind: "npc", status: "dead", title: "Mirella", body: "Traiu o grupo.", tags: [], aliases: [], relations: [], attachments: [], mentions: [], images: [], details: null, subject: null, portraitUrl: null, sources: [], timeline: null, publishedAt: null, moments: true, ...over,
})
const past: JournalMomentsDto = {
    sessions: [{ id: "c", startedAt: day(3), moment: "a" }, { id: "a", startedAt: day(2), moment: "a" }, { id: "z", startedAt: day(1), moment: null }],
    moments: [{ session: "a", startedAt: day(2), entry: entry({ status: "alive", body: "Aliada do grupo.", moments: undefined }) }],
}
const show = (over: Partial<JournalEntryDto> = {}) => renderWithQueryClient(<JournalEntryCard entry={entry(over)} campaignId="c1" color="#fff" highlighted={false} />)
async function choose(name: string) {
    fireEvent.click(await screen.findByRole("combobox", { name: "Ver esta entrada em" }))
    fireEvent.click(await screen.findByRole("option", { name }))
}
beforeEach(() => {
    vi.clearAllMocks()
    http.get.mockResolvedValue({ data: { success: true, data: past } })
    http.post.mockResolvedValue({ data: { success: true, data: { hidden: 1 } } })
})

describe("na sessão de… × hoje", () => {
    it("só busca quando alguém pede, e mostra a entrada como estava", async () => {
        show()
        expect(screen.getByText("Traiu o grupo.")).toBeTruthy()
        expect(http.get).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: /Ver como era/ }))
        await choose("Na sessão de 02/12/2026")
        expect(await screen.findByText("Aliada do grupo.")).toBeTruthy()
        expect(screen.queryByText("Traiu o grupo.")).toBeNull()
        expect(screen.getByTestId("journal-entry-status").dataset.status).toBe("alive")
        await choose("Na sessão de 03/12/2026")
        expect(await screen.findByText(/Nada mudou aqui nesta sessão: vale o que se sabia desde 02\/12\/2026/)).toBeTruthy()
        await choose("Na sessão de 01/12/2026")
        expect(await screen.findByText("Nada estava registrado até esta sessão.")).toBeTruthy()
        expect(screen.queryByText("Aliada do grupo.")).toBeNull()
        await choose("Hoje")
        expect(await screen.findByText("Traiu o grupo.")).toBeTruthy()
    })

    it("sem época, o botão não aparece; ocultar é só do mestre e pede confirmação", async () => {
        const { unmount } = show({ moments: undefined })
        expect(screen.queryByRole("button", { name: /Ver como era/ })).toBeNull()
        unmount()
        http.get.mockResolvedValue({ data: { success: true, data: { ...past, open: true } } })
        show()
        fireEvent.click(screen.getByRole("button", { name: /Ver como era/ }))
        fireEvent.click(await screen.findByRole("button", { name: /Ocultar épocas/ }))
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Ocultar" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/journal/entries/e1/moments/hide"))
    })
})

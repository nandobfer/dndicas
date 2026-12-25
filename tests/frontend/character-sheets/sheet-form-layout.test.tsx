/** @vitest-environment happy-dom */
import type { ComponentProps } from "react"
import { render, screen } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { SheetForm } from "@/features/character-sheets/components/sheet-form"
import type { CharacterSheetFull } from "@/features/character-sheets/types/character-sheet.types"

const view = vi.hoisted(() => ({ desktop: false }))
const block = vi.hoisted(() => (name: string) =>
    function Block({ forceDesktopLayout }: { forceDesktopLayout?: boolean }) {
        return <div data-testid={name} data-forced={String(!!forceDesktopLayout)} />
    },
)

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u", isSignedIn: true, isLoaded: true }) }))
vi.mock("@/core/hooks/useMediaQuery", () => ({ useMediaQuery: () => view.desktop }))
vi.mock("@/features/character-sheets/api/character-sheets-queries", () => ({ useItems: () => ({ data: [] }) }))
vi.mock("@/features/character-sheets/hooks/use-sheet-auto-save", () => ({ useSheetAutoSave: () => ({}) }))
vi.mock("@/features/character-sheets/hooks/use-character-sheet-realtime", () => ({ useCharacterSheetRealtime: () => undefined }))
vi.mock("@/features/character-sheets/hooks/use-sheet-mention-sync", () => ({ useSheetMentionSync: () => undefined }))
vi.mock("@/features/character-sheets/components/sheet-attributes-left", () => ({ useSheetAttributesLeftSections: () => ({}) }))
vi.mock("@/features/character-sheets/components/sheet-attributes-right", () => ({ useSheetAttributesRightSections: () => null }))
vi.mock("@/features/character-sheets/components/sheet-attacks-and-traits", () => ({ useSheetAttacksAndTraitsSections: () => ({}) }))
vi.mock("@/features/character-sheets/components/item-list", () => ({ ItemList: () => null }))
vi.mock("@/features/character-sheets/components/spell-list", () => ({ SpellList: () => null }))
vi.mock("@/features/character-sheets/components/sheet-header", () => ({
    SheetHeader: block("cabeçalho"),
    useSheetHeaderSections: () => ({ identityCard: <div data-testid="empilhada" /> }),
}))
vi.mock("@/features/character-sheets/components/sheet-attributes-and-items", () => ({ SheetAttributesAndItems: block("atributos") }))
vi.mock("@/features/character-sheets/components/sheet-attacks-traits-spells", () => ({ SheetAttacksTraitsSpells: block("ataques") }))
vi.mock("@/features/character-sheets/components/sheet-notes", () => ({ SheetNotes: block("notas") }))

const sheet = { _id: "x", slug: "ana", userId: "u" } as unknown as CharacterSheetFull
/** Monta a ficha e espera o quadro em que ela passa a seguir a tela. */
async function open(props: Partial<ComponentProps<typeof SheetForm>> = {}) {
    const { container } = render(<SheetForm sheet={sheet} {...props} />)
    await vi.waitFor(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    return container
}
const forced = () => Object.fromEntries(["cabeçalho", "atributos", "ataques", "notas"].map((name) => [name, screen.getByTestId(name).dataset.forced === "true"]))

beforeEach(() => {
    view.desktop = false
})

it("o layout desktop forçado vale em todos os blocos, mesmo em tela estreita", async () => {
    const container = await open({ layoutMode: "desktop" })
    expect(screen.queryByTestId("empilhada")).toBeNull()
    expect(forced()).toEqual({ cabeçalho: true, atributos: true, ataques: true, notas: true })
    expect(container.innerHTML).not.toMatch(/\b(sm|md|lg):/)
})
it("no Owlbear, que já forçava o desktop, cabeçalho e notas não mudam", async () => {
    await open({ layoutMode: "desktop", runtimeContext: "owlbear" })
    expect(forced()).toEqual({ cabeçalho: false, atributos: true, ataques: true, notas: false })
})
it("na página da ficha o layout segue a tela", async () => {
    await open()
    expect(await screen.findByTestId("empilhada")).toBeInTheDocument()
    expect(screen.queryByTestId("cabeçalho")).toBeNull()
})
it("na página da ficha em desktop nada é forçado", async () => {
    view.desktop = true
    await open()
    expect(screen.queryByTestId("empilhada")).toBeNull()
    expect(forced()).toEqual({ cabeçalho: false, atributos: false, ataques: false, notas: false })
})

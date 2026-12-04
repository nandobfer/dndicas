/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { useForm, useWatch, type UseFormReturn } from "react-hook-form"
import { renderWithQueryClient } from "../test-utils"
import { DEFAULT_MADDOX_SETTINGS, type MaddoxSettings } from "@/features/maddox/schemas"
import { DEFAULT_OPEX_AGENT_SETTINGS, type OpexAgentSettings } from "@/features/opex-agent/schemas"
import { DEFAULT_ENTITY_UNDERSTANDING_SETTINGS } from "@/features/ai/schemas"
import type { ProviderModelFields } from "@/features/ai/components/agents/ProviderModelCard"
import type { MaddoxModelPrefix } from "@/features/maddox/components/settings/MaddoxModelFields"

/**
 * DND-81: todo seletor de provedor de texto mostra a mesma lista (mesmos itens, mesma ordem), vinda de
 * `textProviderOptions`. Se um seletor voltar a usar uma lista fixa própria, a comparação quebra.
 */

const healthy = (id: string, name = id) => ({ id, name, configured: true, health: { status: "ok" } })
const ALL_INTEGRATIONS = [
    healthy("ai_opencode"),
    healthy("ai_gemini"),
    healthy("ai_command_code"),
    healthy("ai_vercel_gateway"),
    healthy("ai_jev"),
    healthy("ai_custom_kado", "Kado"),
]
let integrations = ALL_INTEGRATIONS

/** Mesmo objeto a cada render: a aba reinicia o formulário quando `data` muda. */
const understandingQuery = {
    data: { settings: structuredClone(DEFAULT_ENTITY_UNDERSTANDING_SETTINGS), isDefault: true, availability: { available: false, reason: "Desativada" }, updatedAt: null },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
}
const saveUnderstanding = { mutateAsync: vi.fn(), isPending: false }

vi.mock("@/features/ai/hooks/useAi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/features/ai/hooks/useAi")>()
    return {
        ...actual,
        useAiProviderStatuses: (includeAll = false) => ({ providers: actual.toProviderStatuses(integrations as never, includeAll) }),
        useAiModels: () => ({ data: [], isLoading: false, isError: false }),
        useAiAgents: () => ({ data: [], isLoading: false, isError: false }),
        useEntityUnderstandingSettings: () => understandingQuery,
        useSaveEntityUnderstandingSettings: () => saveUnderstanding,
    }
})

const { useAiProviderStatuses } = await import("@/features/ai/hooks/useAi")
const { ProviderModelCard } = await import("@/features/ai/components/agents/ProviderModelCard")
const { OpexModelCard } = await import("@/features/opex-agent/components/settings/OpexModelCard")
const { EntityUnderstandingTab } = await import("@/features/ai/components/agents/EntityUnderstandingTab")
const { MaddoxModelFields } = await import("@/features/maddox/components/settings/MaddoxModelFields")

const EXPECTED = ["OpenCode", "Gemini", "Anthropic", "OpenAI", "DeepSeek", "OpenCode Go", "Command Code", "Vercel AI Gateway", "Kado"]
const SAME_AS = /^Mesmo d/

/** Valor atual do provedor no formulário (para conferir a seleção). */
function Watched({ form, name }: { form: UseFormReturn<never>; name: string }) {
    const value = useWatch({ control: form.control, name: name as never })
    return <output data-testid="selected">{String(value ?? "")}</output>
}

function ImporterHarness({ initial = null }: { initial?: string | null }) {
    const { providers } = useAiProviderStatuses()
    const form = useForm<ProviderModelFields>({ defaultValues: { provider: initial as never, model: null, agent: null, variant: null } })
    return (
        <>
            <ProviderModelCard form={form} providers={providers} onProviderChange={(next) => form.setValue("provider", next)} />
            <Watched form={form as never} name="provider" />
        </>
    )
}

function OpexHarness({ target, initial = null }: { target: "main" | "title"; initial?: string | null }) {
    const { providers } = useAiProviderStatuses()
    const defaults = structuredClone(DEFAULT_OPEX_AGENT_SETTINGS)
    defaults[target].provider = initial as never
    const form = useForm<OpexAgentSettings>({ defaultValues: defaults })
    return (
        <>
            <OpexModelCard form={form} target={target} providers={providers} title="Cartão" description="Teste" />
            <Watched form={form as never} name={`${target}.provider`} />
        </>
    )
}

function MaddoxHarness({ prefix, initial = null }: { prefix: MaddoxModelPrefix; initial?: string | null }) {
    const { providers } = useAiProviderStatuses(true)
    const defaults = structuredClone(DEFAULT_MADDOX_SETTINGS)
    defaults.rigorModels.main = [{ rigor: "rigoroso", provider: null, model: null, agent: null, variant: null }]
    if (prefix === "rigorModels.main.0") defaults.rigorModels.main[0]!.provider = initial as never
    else if (prefix === "main" || prefix === "interviewer" || prefix === "opexCharacter") defaults[prefix].provider = initial as never
    const form = useForm<MaddoxSettings>({ defaultValues: defaults })
    return (
        <>
            <MaddoxModelFields form={form} prefix={prefix} idPrefix="t" providers={providers} allowSameAsMain={prefix !== "main"} showDisconnectedNotice={prefix === "main"} />
            <Watched form={form as never} name={`${prefix}.provider`} />
        </>
    )
}

const radios = () => within(screen.getAllByRole("radiogroup")[0]!).getAllByRole("radio") as HTMLButtonElement[]
const labels = () => radios().map((radio) => radio.textContent ?? "").filter((label) => !SAME_AS.test(label))
const radioOf = (label: string) => radios().find((radio) => radio.textContent === label)!

type Case = { name: string; render: (initial?: string | null) => unknown; restricted: boolean; notice: boolean }
const cases: Case[] = [
    { name: "Importador 5etools (referência)", render: (initial) => renderWithQueryClient(<ImporterHarness initial={initial} />), restricted: false, notice: true },
    { name: "Agente Opex: principal", render: (initial) => renderWithQueryClient(<OpexHarness target="main" initial={initial} />), restricted: true, notice: true },
    { name: "Agente Opex: título e resumo", render: (initial) => renderWithQueryClient(<OpexHarness target="title" initial={initial} />), restricted: true, notice: false },
    { name: "Agente Maddox: narrador", render: (initial) => renderWithQueryClient(<MaddoxHarness prefix="main" initial={initial} />), restricted: false, notice: true },
    { name: "Agente Maddox: entrevistador", render: (initial) => renderWithQueryClient(<MaddoxHarness prefix="interviewer" initial={initial} />), restricted: false, notice: false },
    { name: "Personagem Opex", render: (initial) => renderWithQueryClient(<MaddoxHarness prefix="opexCharacter" initial={initial} />), restricted: false, notice: false },
    { name: "Agente Maddox: bloco por rigor", render: (initial) => renderWithQueryClient(<MaddoxHarness prefix="rigorModels.main.0" initial={initial} />), restricted: false, notice: false },
]

beforeEach(() => {
    integrations = ALL_INTEGRATIONS
    understandingQuery.data.settings = structuredClone(DEFAULT_ENTITY_UNDERSTANDING_SETTINGS)
})

describe("seletores de provedor de texto: mesma lista em todos os agentes (DND-81)", () => {
    it.each(cases)("$name mostra a lista completa e permite escolher o provedor customizado", async ({ render, restricted }) => {
        render()
        expect(labels()).toEqual(EXPECTED)
        const opencode = radioOf("OpenCode")
        expect(opencode.disabled).toBe(restricted)
        if (restricted) expect(opencode.title).toBe("OpenCode: não executa as ferramentas do app neste agente")
        for (const label of ["Command Code", "Vercel AI Gateway", "Kado"]) expect(radioOf(label).disabled).toBe(false)
        fireEvent.click(radioOf("Kado"))
        await waitFor(() => expect(screen.getByTestId("selected").textContent).toBe("custom-kado"))
    })

    it("Entender com IA mostra a mesma lista, com o OpenCode desabilitado pelo motivo", async () => {
        renderWithQueryClient(<EntityUnderstandingTab onDirtyChange={vi.fn()} />)
        await waitFor(() => expect(screen.getAllByRole("radiogroup").length).toBeGreaterThan(0))
        expect(labels()).toEqual(EXPECTED)
        expect(radioOf("OpenCode").disabled).toBe(true)
        expect(radioOf("Kado").disabled).toBe(false)
        expect(screen.getByText(/O OpenCode fica desabilitado: ele não executa as ferramentas do app neste agente/)).toBeTruthy()
    })
})

describe("só o OpenCode conectado", () => {
    const NOTICE = /Nenhum provedor conectado/

    it.each(cases)("$name mantém a lista visível (com o aviso onde houver)", ({ render, restricted, notice }) => {
        integrations = [healthy("ai_opencode")]
        render()
        expect(labels()).toEqual(EXPECTED.slice(0, -1))
        expect(radioOf("OpenCode").disabled).toBe(restricted)
        expect(Boolean(screen.queryByText(NOTICE))).toBe(notice && restricted)
    })

    it("Entender com IA mostra o aviso junto da lista, com o OpenCode desabilitado pelo motivo", async () => {
        integrations = [healthy("ai_opencode")]
        renderWithQueryClient(<EntityUnderstandingTab onDirtyChange={vi.fn()} />)
        await waitFor(() => expect(screen.getAllByRole("radiogroup").length).toBeGreaterThan(0))
        expect(screen.getByText(/Nenhum provedor conectado que execute as ferramentas do app/)).toBeTruthy()
        expect(labels()).toEqual(EXPECTED.slice(0, -1))
        expect(radioOf("OpenCode").disabled).toBe(true)
        expect(radioOf("OpenCode").title).toBe("OpenCode: não executa as ferramentas do app neste agente")
    })
})

describe("provedor customizado salvo e depois excluído", () => {
    it.each(cases)("$name marca \"Provedor removido\" e pede para trocar", ({ render }) => {
        integrations = ALL_INTEGRATIONS.filter((item) => item.id !== "ai_custom_kado")
        render("custom-kado")
        const removed = radioOf("Provedor removido")
        expect(removed.disabled).toBe(true)
        expect(removed.getAttribute("aria-checked")).toBe("true")
        const alert = screen.getByRole("alert").textContent ?? ""
        expect(alert).toMatch(/O provedor salvo nesta seleção foi excluído: escolha outro provedor/)
        // O aviso fala só da seleção: a disponibilidade do agente fica no aviso da aba, pelo estado real.
        expect(alert).not.toMatch(/indisponível/)
        expect(labels()).toEqual([...EXPECTED.slice(0, -1), "Provedor removido"])
    })

    it.each(cases)("$name continua alcançável e trocável pelo teclado (Tab e setas)", async ({ render }) => {
        integrations = ALL_INTEGRATIONS.filter((item) => item.id !== "ai_custom_kado")
        render("custom-kado")
        const entries = radios().filter((radio) => radio.tabIndex === 0)
        expect(entries).toHaveLength(1)
        const entry = entries[0]!
        // Ponto de entrada: a primeira opção habilitada ("Mesmo do…" quando houver; senão o OpenCode ou o Gemini).
        expect(entry.disabled).toBe(false)
        expect(entry).toBe(radios().find((radio) => !radio.disabled))
        entry.focus()
        expect(document.activeElement).toBe(entry)
        fireEvent.keyDown(entry, { key: "End" })
        // A última habilitada é o Vercel AI Gateway (o "Provedor removido" é pulado).
        await waitFor(() => expect(radioOf("Vercel AI Gateway").getAttribute("aria-checked")).toBe("true"))
        expect(screen.getByTestId("selected").textContent).toBe("vercel-gateway")
        expect(screen.queryByText("Provedor removido")).toBeNull()
    })

    it("Entender com IA marca \"Provedor removido\"", async () => {
        integrations = ALL_INTEGRATIONS.filter((item) => item.id !== "ai_custom_kado")
        understandingQuery.data.settings.main.provider = "custom-kado" as never
        renderWithQueryClient(<EntityUnderstandingTab onDirtyChange={vi.fn()} />)
        await waitFor(() => expect(radioOf("Provedor removido")).toBeTruthy())
        expect(screen.getByRole("alert").textContent).toMatch(/O provedor salvo nesta seleção foi excluído/)
    })

    it("provedor salvo que ainda existe não é marcado como removido", () => {
        assertKeptSelection(cases)
    })
})

function assertKeptSelection(list: Case[]) {
    for (const item of list) {
        const { unmount } = item.render("custom-kado") as { unmount: () => void }
        expect(screen.queryByText("Provedor removido")).toBeNull()
        expect(radioOf("Kado").getAttribute("aria-checked")).toBe("true")
        unmount()
    }
}

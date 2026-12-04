/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from "vitest"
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
const integrations = [
    healthy("ai_opencode"),
    healthy("ai_gemini"),
    healthy("ai_command_code"),
    healthy("ai_vercel_gateway"),
    healthy("ai_jev"),
    healthy("ai_custom_kado", "Kado"),
]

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

function ImporterHarness() {
    const { providers } = useAiProviderStatuses()
    const form = useForm<ProviderModelFields>({ defaultValues: { provider: null, model: null, agent: null, variant: null } })
    return (
        <>
            <ProviderModelCard form={form} providers={providers} onProviderChange={(next) => form.setValue("provider", next)} />
            <Watched form={form as never} name="provider" />
        </>
    )
}

function OpexHarness({ target }: { target: "main" | "title" }) {
    const { providers } = useAiProviderStatuses()
    const form = useForm<OpexAgentSettings>({ defaultValues: structuredClone(DEFAULT_OPEX_AGENT_SETTINGS) })
    return (
        <>
            <OpexModelCard form={form} target={target} providers={providers} title="Cartão" description="Teste" />
            <Watched form={form as never} name={`${target}.provider`} />
        </>
    )
}

function MaddoxHarness({ prefix }: { prefix: MaddoxModelPrefix }) {
    const { providers } = useAiProviderStatuses(true)
    const defaults = structuredClone(DEFAULT_MADDOX_SETTINGS)
    defaults.rigorModels.main = [{ rigor: "rigoroso", provider: null, model: null, agent: null, variant: null }]
    const form = useForm<MaddoxSettings>({ defaultValues: defaults })
    return (
        <>
            <MaddoxModelFields form={form} prefix={prefix} idPrefix="t" providers={providers} allowSameAsMain={prefix !== "main"} />
            <Watched form={form as never} name={`${prefix}.provider`} />
        </>
    )
}

const radios = () => within(screen.getAllByRole("radiogroup")[0]!).getAllByRole("radio") as HTMLButtonElement[]
const labels = () => radios().map((radio) => radio.textContent ?? "").filter((label) => !SAME_AS.test(label))
const radioOf = (label: string) => radios().find((radio) => radio.textContent === label)!

const cases: Array<{ name: string; render: () => unknown; restricted: boolean }> = [
    { name: "Importador 5etools (referência)", render: () => renderWithQueryClient(<ImporterHarness />), restricted: false },
    { name: "Agente Opex: principal", render: () => renderWithQueryClient(<OpexHarness target="main" />), restricted: true },
    { name: "Agente Opex: título e resumo", render: () => renderWithQueryClient(<OpexHarness target="title" />), restricted: true },
    { name: "Agente Maddox: narrador", render: () => renderWithQueryClient(<MaddoxHarness prefix="main" />), restricted: false },
    { name: "Agente Maddox: entrevistador", render: () => renderWithQueryClient(<MaddoxHarness prefix="interviewer" />), restricted: false },
    { name: "Personagem Opex", render: () => renderWithQueryClient(<MaddoxHarness prefix="opexCharacter" />), restricted: false },
    { name: "Agente Maddox: bloco por rigor", render: () => renderWithQueryClient(<MaddoxHarness prefix="rigorModels.main.0" />), restricted: false },
]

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

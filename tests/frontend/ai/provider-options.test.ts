import { describe, expect, it } from "vitest"
import { toProviderStatuses } from "@/features/ai/hooks/useAi"
import { anyTextProviderConnected, isRemovedTextProvider, textProviderOptions } from "@/features/ai/provider-options"
import { OPEX_PROVIDER_RESTRICTIONS } from "@/features/opex-agent/constants"

const healthy = (id: string, name = id) => ({ id, name, configured: true, health: { status: "ok" } })
const integrations = [healthy("ai_gemini"), healthy("ai_command_code"), healthy("ai_vercel_gateway"), healthy("ai_jev"), healthy("ai_custom_kado", "Kado")]

describe("textProviderOptions (fonte única dos seletores de provedor de texto, DND-81)", () => {
    it("lista os fixos de texto na ordem da biblioteca e depois os customizados, sem o JEV, mesmo com includeAll", () => {
        const expected = ["OpenCode", "Gemini", "Anthropic", "OpenAI", "DeepSeek", "OpenCode Go", "Command Code", "Vercel AI Gateway", "Kado"]
        expect(textProviderOptions(toProviderStatuses(integrations as never)).map((option) => option.label)).toEqual(expected)
        expect(textProviderOptions(toProviderStatuses(integrations as never, true)).map((option) => option.label)).toEqual(expected)
    })

    it("desabilita o não conectado com o motivo e habilita o conectado", () => {
        const options = textProviderOptions(toProviderStatuses(integrations as never))
        expect(options.find((option) => option.value === "anthropic")).toEqual({ value: "anthropic", label: "Anthropic", disabled: true, title: "Anthropic: não conectado" })
        expect(options.find((option) => option.value === "custom-kado")).toEqual({ value: "custom-kado", label: "Kado", disabled: false, title: "Kado" })
    })

    it("a restrição do agente desabilita o provedor mesmo conectado, com o motivo", () => {
        const options = textProviderOptions(toProviderStatuses([healthy("ai_opencode")] as never), OPEX_PROVIDER_RESTRICTIONS)
        expect(options.find((option) => option.value === "opencode")).toEqual({ value: "opencode", label: "OpenCode", disabled: true, title: "OpenCode: não executa as ferramentas do app neste agente" })
        expect(anyTextProviderConnected(toProviderStatuses([healthy("ai_opencode")] as never), OPEX_PROVIDER_RESTRICTIONS)).toBe(false)
        expect(anyTextProviderConnected(toProviderStatuses([healthy("ai_opencode")] as never))).toBe(true)
    })

    it("provedor customizado salvo e excluído é reconhecido; sem a lista carregada, não", () => {
        const statuses = toProviderStatuses(integrations as never)
        expect(isRemovedTextProvider(statuses, "custom-velho")).toBe(true)
        expect(isRemovedTextProvider(statuses, "custom-kado")).toBe(false)
        expect(isRemovedTextProvider(statuses, "gemini")).toBe(false)
        expect(isRemovedTextProvider([], "custom-velho")).toBe(false)
    })
})

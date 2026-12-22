import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createOpexDynamicTurn, PROXY_CALL_ERROR_TEXT, proxyErrorText, redactCallInput } from "@/features/opex-agent/server/dynamic-tools"
import { OPEX_TOOL_EXECUTE, OPEX_TOOL_SEARCH } from "@/features/opex-agent/dynamic-tools"
import { buildToolRuntime } from "@/features/opex-agent/server/tool-runtime"
import type { OpexTool, OpexToolContext } from "@/features/opex-agent/server/tools/define"

/** Ferramentas sob demanda do Agente Opex: núcleo fixo, busca e execução pela proxy (sem banco nem provedor). */

const tool = (over: Partial<OpexTool> & Pick<OpexTool, "name" | "group">): OpexTool => ({
    label: over.name,
    description: `Ferramenta ${over.name}.`,
    risk: "read",
    input: z.object({}),
    execute: async () => ({ ok: true }),
    ...over,
})

const updateSheet = vi.fn(async (input: unknown) => input)
const removeJob = vi.fn(async () => ({ removido: true }))
const overview = tool({ name: "get_app_overview", group: "context" })
const journal = tool({ name: "search_campaign_journal", group: "campaign-journal" })
const sheet = tool({ name: "update_sheet", group: "characters", label: "Editar ficha", description: "Edita uma ficha do usuário.", risk: "write", input: z.object({ nome: z.string(), senha: z.string().optional() }), execute: updateSheet, redact: (input) => ({ ...(input as object), senha: "[oculto]" }) })
const job = tool({ name: "cancel_job", group: "jobs", label: "Cancelar lembrete", description: "Cancela um lembrete agendado.", risk: "destructive", execute: removeJob })
const all = [overview, journal, sheet, job]

const context = { sessionId: "s1" } as unknown as OpexToolContext
const confirmation = { actionId: "a1", summary: "Cancelar" }

function runtime(authorize?: (def: OpexTool) => Promise<void>) {
    const requestConfirmation = vi.fn(async () => confirmation as never)
    const built = buildToolRuntime(all, context, {}, { requestConfirmation, authorize }, createOpexDynamicTurn(all))
    const call = (name: string, input: unknown) => built.tools[name]!.execute!(input as never, { toolCallId: "c1", messages: [] } as never) as Promise<never>
    return { ...built, call, requestConfirmation }
}

describe("Agente Opex: ferramentas sob demanda", () => {
    it("manda ao modelo só o núcleo e as duas meta-ferramentas; o resto aparece no catálogo do prompt", () => {
        const turn = createOpexDynamicTurn(all)!
        expect(turn.tools.map((item) => item.name)).toEqual(["get_app_overview", "search_campaign_journal", OPEX_TOOL_SEARCH, OPEX_TOOL_EXECUTE])
        expect(turn.promptBlock).toContain(OPEX_TOOL_SEARCH)
        expect(createOpexDynamicTurn([overview, journal])).toBeNull()
    })

    it("a busca acha pelo pedido e devolve o esquema; ferramenta não permitida nunca aparece", async () => {
        const { call } = runtime()
        const found = (await call(OPEX_TOOL_SEARCH, { consulta: "editar ficha" })) as { encontradas: { nome: string; esquema: unknown }[] }
        expect(found.encontradas[0]).toMatchObject({ nome: "update_sheet", esquema: { type: "object" } })
        expect(await call(OPEX_TOOL_SEARCH, { nome: "update_integration" })).toMatchObject({ encontradas: [] })
        expect(JSON.stringify(await call(OPEX_TOOL_EXECUTE, { nome: "update_integration", entrada: {} }))).toContain("TOOL_UNAVAILABLE")
    })

    it("a proxy executa a ferramenta real; entrada inválida volta com o campo e o esquema, sem executar", async () => {
        updateSheet.mockClear()
        const { call } = runtime()
        expect(await call(OPEX_TOOL_EXECUTE, { nome: "update_sheet", entrada: {} })).toMatchObject({ erro: "INVALID_INPUT", campos: [{ campo: "nome" }] })
        expect(updateSheet).not.toHaveBeenCalled()
        expect(await call(OPEX_TOOL_EXECUTE, { nome: "update_sheet", entrada: { nome: "Lia" } })).toEqual({ nome: "Lia" })
    })

    it("destrutiva pela proxy pede a confirmação da ferramenta real, e a autorização é conferida nela", async () => {
        removeJob.mockClear()
        const first = runtime()
        expect(await first.call(OPEX_TOOL_EXECUTE, { nome: "cancel_job", entrada: {} })).toMatchObject({ status: "confirmation_required" })
        expect(first.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({ name: "cancel_job" }), {}, "c1")
        const authorize = vi.fn(async (def: OpexTool) => {
            throw new Error(`sem acesso a ${def.name}`)
        })
        await expect(runtime(authorize).call(OPEX_TOOL_EXECUTE, { nome: "cancel_job", entrada: {} })).rejects.toThrow()
        expect(authorize).toHaveBeenCalledWith(expect.objectContaining({ name: "cancel_job" }), {})
        expect(removeJob).not.toHaveBeenCalled()
    })

    it("o card e o histórico mascaram a entrada da ferramenta real, e o erro do envelope não repete o que chegou", () => {
        const find = (name: string) => all.find((item) => item.name === name)
        expect(redactCallInput(OPEX_TOOL_EXECUTE, { nome: "update_sheet", entrada: { nome: "Lia", senha: "abc" } }, find)).toEqual({ nome: "update_sheet", entrada: { nome: "Lia", senha: "[oculto]" } })
        expect(JSON.stringify(redactCallInput(OPEX_TOOL_EXECUTE, { nome: "update_sheet", entrada: { senha: "abc" } }, find))).not.toContain("abc")
        expect(proxyErrorText(OPEX_TOOL_EXECUTE, "c1", new Set())).toBe(PROXY_CALL_ERROR_TEXT)
        expect(proxyErrorText(OPEX_TOOL_EXECUTE, "c1", new Set(["c1"]))).toBeNull()
    })
})

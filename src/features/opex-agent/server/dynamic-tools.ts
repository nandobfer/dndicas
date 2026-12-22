import { z } from "zod"
import {
    budgetedSearchResult,
    cachedSchema,
    DYNAMIC_SEARCH_LIMIT,
    dynamicToolsPromptBlock,
    NOTHING_FOUND,
    oneLineSummary,
    SCHEMA_MAX_PARTS,
    schemaByNameResult,
    searchTools,
    withReadableParts,
    type DynamicDomain,
    type DynamicSearchResult,
    type DynamicSearchResultHit,
    type DynamicToolEntry,
} from "@nandobfer/integracoes/modules/integrations/ia/ai/dynamic-tools/index"
import { OPEX_TOOL_GROUP_LABELS, OPEX_TOOL_GROUPS, type OpexToolGroup } from "../constants"
import { OPEX_META_TOOL_INFO, OPEX_TOOL_EXECUTE, OPEX_TOOL_SEARCH } from "../dynamic-tools"
import { OpexToolError, type OpexTool } from "./tools/define"

/**
 * Ponte do Agente Opex com o núcleo de ferramentas sob demanda da lib. O provedor recebe uma lista curta e fixa: o
 * núcleo mais `ferramentas_buscar` e `ferramenta_executar`. A busca devolve o esquema de entrada, e a proxy executa pelo
 * nome qualquer ferramenta do POOL do turno, que já chega filtrado (desligadas, papel, permissões e campanha). Nome
 * desconhecido, desligado ou proibido recebe o mesmo erro. A execução real é do runtime (`tool-runtime.ts`), pelo mesmo
 * caminho da chamada direta.
 */

export const TOOL_UNAVAILABLE_TEXT = "TOOL_UNAVAILABLE: ferramenta não encontrada ou indisponível para você."

/** Grupos que vão direto ao modelo; o diário só chega aqui quando a pessoa está numa campanha (`toolInScope`). */
export const OPEX_CORE_GROUPS: ReadonlySet<OpexToolGroup> = new Set(["context", "docs", "catalog", "files", "campaign-journal"])

const CORE_DESCRIPTION = "contexto do app, documentação, catálogo, arquivos do chat e, dentro de uma campanha, o diário dela"

/** Chamada da proxy já resolvida: a ferramenta REAL com a entrada, ou o que volta ao modelo. */
export type OpexProxyCall = { ok: true; tool: OpexTool; args: Record<string, unknown> } | { ok: false; output: unknown }

export interface OpexDynamicTurn {
    /** Núcleo + meta-ferramentas, na ordem fixa em que vão ao provedor. */
    tools: OpexTool[]
    promptBlock: string
    /** Confere `{ nome, entrada }` da proxy contra a ferramenta real. */
    prepareCall(input: unknown): OpexProxyCall
}

/** JSON Schema de uma ferramenta, guardado por processo (o código só muda com deploy). */
export function opexToolJsonSchema(tool: OpexTool): Record<string, unknown> {
    return cachedSchema(`opex:${tool.name}`, () => z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>)
}

function schemaOf(tool: OpexTool): Record<string, unknown> | null {
    try {
        return opexToolJsonSchema(tool)
    } catch {
        return null
    }
}

const entryOf = (tool: OpexTool): DynamicToolEntry => ({
    name: tool.name,
    title: tool.label,
    summary: oneLineSummary(tool.description),
    description: tool.description,
    domain: tool.group,
    domainLabel: OPEX_TOOL_GROUP_LABELS[tool.group].label,
    risk: tool.risk,
})

const searchInput = z.object({
    consulta: z.string().trim().min(2).max(200).optional().describe('O que a pessoa pediu, em poucas palavras (ex.: "editar ficha", "agendar lembrete")'),
    grupo: z.string().trim().min(2).max(80).optional().describe("Domínio do catálogo para restringir a busca (opcional)"),
    nome: z.string().trim().min(1).max(200).optional().describe("Nome exato de uma ferramenta, para ler o esquema dela (inteiro ou por partes)"),
    parte: z.number().int().min(1).max(SCHEMA_MAX_PARTS).optional().describe("Parte do esquema a ler, quando a busca pelo nome avisar que ele vem em partes"),
})

const executeInput = z.object({
    nome: z.string().trim().min(1).max(200).describe("Nome exato da ferramenta, vindo da busca"),
    entrada: z.record(z.string(), z.unknown()).describe("Entrada da ferramenta, seguindo o esquema devolvido pela busca"),
})

const labelOf = (name: string) => OPEX_META_TOOL_INFO.find((item) => item.name === name)!.label

/** Separa o núcleo do pool e monta as meta-ferramentas. Sem nada no pool (ex.: visitantes), devolve `null`: vai tudo direto. */
export function createOpexDynamicTurn(allowed: readonly OpexTool[]): OpexDynamicTurn | null {
    const core = allowed.filter((tool) => OPEX_CORE_GROUPS.has(tool.group))
    const pool = new Map(allowed.filter((tool) => !OPEX_CORE_GROUPS.has(tool.group)).map((tool) => [tool.name, tool]))
    if (!pool.size) return null
    const entries = [...pool.values()].map(entryOf)

    const prepareCall = (raw: unknown): OpexProxyCall => {
        const { nome, entrada = {} } = (raw && typeof raw === "object" ? raw : {}) as { nome?: unknown; entrada?: unknown }
        const tool = typeof nome === "string" ? pool.get(nome) : undefined
        if (!tool) return { ok: false, output: { erro: TOOL_UNAVAILABLE_TEXT } }
        const parsed = tool.input.safeParse(entrada)
        if (parsed.success) return { ok: true, tool, args: entrada as Record<string, unknown> }
        const campos = parsed.error.issues.map((issue) => ({ campo: issue.path.join(".") || "entrada", mensagem: issue.message }))
        return { ok: false, output: { erro: "INVALID_INPUT", campos, esquema: schemaOf(tool) } }
    }

    const hitOf = (tool: OpexTool) => ({ nome: tool.name, titulo: tool.label, resumo: oneLineSummary(tool.description), risco: tool.risk })

    const search = (args: z.infer<typeof searchInput>): DynamicSearchResult => {
        if (args.nome) {
            const tool = pool.get(args.nome)
            const esquema = tool ? schemaOf(tool) : null
            return tool && esquema ? schemaByNameResult(hitOf(tool), esquema, args.parte ?? 1) : { encontradas: [], aviso: NOTHING_FOUND }
        }
        if (!args.consulta) return { encontradas: [], aviso: "Informe a consulta (o que a pessoa pediu) ou o nome exato da ferramenta." }
        const hits = searchTools(entries, { consulta: args.consulta, dominio: args.grupo ?? null, limite: DYNAMIC_SEARCH_LIMIT })
        const found = hits.flatMap((hit): DynamicSearchResultHit[] => {
            const tool = pool.get(hit.name)!
            const esquema = schemaOf(tool)
            return esquema ? [{ ...hitOf(tool), esquema }] : []
        })
        if (!found.length) return { encontradas: [], aviso: NOTHING_FOUND }
        return withReadableParts(budgetedSearchResult(found), (name) => schemaOf(pool.get(name)!))
    }

    const searchTool: OpexTool = {
        name: OPEX_TOOL_SEARCH,
        group: "context",
        label: labelOf(OPEX_TOOL_SEARCH),
        description:
            "Busca, entre as ferramentas que você pode usar e que não estão na lista direta, as que atendem ao pedido. Devolve nome, título, resumo, risco e o esquema de entrada de cada uma (até 6). Com { nome } (e { nome, parte }), lê o esquema de uma ferramenta pelo nome.",
        risk: "read",
        input: searchInput,
        execute: async (raw) => search(searchInput.parse(raw)),
    }
    const executeTool: OpexTool = {
        name: OPEX_TOOL_EXECUTE,
        group: "context",
        label: labelOf(OPEX_TOOL_EXECUTE),
        description:
            "Executa uma ferramenta encontrada por ferramentas_buscar: { nome, entrada }, com o nome exato e a entrada seguindo o esquema. A ferramenta executada segue as mesmas regras de confirmação dela. Se voltar INVALID_INPUT, corrija os campos indicados.",
        risk: "read",
        input: executeInput,
        execute: async () => {
            throw new OpexToolError("ferramenta_executar só roda pelo runtime do turno")
        },
    }
    // Ordem fixa dos domínios: o prompt de sistema não muda entre os turnos.
    const domains: DynamicDomain[] = OPEX_TOOL_GROUPS.map((id) => ({
        id,
        label: OPEX_TOOL_GROUP_LABELS[id].label,
        summary: OPEX_TOOL_GROUP_LABELS[id].description,
        count: entries.filter((entry) => entry.domain === id).length,
    })).filter((domain) => domain.count > 0)
    return {
        tools: [...core, searchTool, executeTool],
        promptBlock: dynamicToolsPromptBlock({ domains, coreDescription: CORE_DESCRIPTION, searchTool: OPEX_TOOL_SEARCH, executeTool: OPEX_TOOL_EXECUTE }),
        prepareCall,
    }
}

/** Ferramenta REAL de uma chamada: na proxy, a do `nome` com a entrada interna; nas demais, a própria. */
export function realToolCall(toolName: string, input: unknown): { name: string; input: unknown } {
    if (toolName === OPEX_TOOL_EXECUTE && input && typeof input === "object") {
        const { nome, entrada } = input as { nome?: unknown; entrada?: unknown }
        if (typeof nome === "string" && nome) return { name: nome, input: entrada ?? {} }
    }
    return { name: toolName, input }
}

/** Entrada sem segredos. Com `strict`, entrada que não valida numa ferramenta com `redact` não sai (não há como mascarar). */
function redactWith(tool: OpexTool | undefined, input: unknown, strict: boolean): unknown {
    if (!tool) return strict ? {} : input
    if (!tool.redact) return input
    const parsed = tool.input.safeParse(input)
    return parsed.success ? tool.redact(parsed.data) : strict ? {} : input
}

/** Entrada da chamada como vai para o card e o histórico; na proxy, a `entrada` passa pelo `redact` da ferramenta real. */
export function redactCallInput(toolName: string, input: unknown, find: (name: string) => OpexTool | undefined): unknown {
    if (toolName !== OPEX_TOOL_EXECUTE) return redactWith(find(toolName), input, false)
    const call = realToolCall(toolName, input)
    if (call.name === toolName) return {}
    return { nome: call.name, entrada: redactWith(find(call.name), call.input, true) }
}

export const PROXY_CALL_ERROR_TEXT = "Chamada inválida de ferramenta_executar: informe { nome, entrada } com o nome exato devolvido pela busca."

/**
 * Erro de validação do envelope da proxy (a chamada não chegou ao `execute`): a mensagem da SDK repete a entrada recebida,
 * que pode ter segredos, e vira um texto fixo. `null` = mantém a mensagem original.
 */
export function proxyErrorText(toolName: string, toolCallId: string | undefined, executed: ReadonlySet<string>): string | null {
    return toolName === OPEX_TOOL_EXECUTE && !(toolCallId && executed.has(toolCallId)) ? PROXY_CALL_ERROR_TEXT : null
}

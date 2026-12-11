import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { registerCampaignTool, type CampaignMcpContext } from "./context"

/**
 * Memórias globais do Maddox pelo terminal (DND-28): o canal `dndicas/maddox` do Engramind — aprendizados e instruções que
 * o Maddox segue em todas as campanhas (as mesmas que entram nas instruções do narrador). Qualquer usuário autenticado
 * do MCP lê e grava (o jogo pelo terminal é singleplayer; não há distinção de dono). Sem exclusão: a administração da lista
 * fica na configuração do Agente Maddox.
 */

const MADDOX_GLOBAL_CHANNEL = "dndicas/maddox"
const UNAVAILABLE = "A rede de memórias (integração Engramind) não está disponível: as memórias globais do Maddox não podem ser lidas nem gravadas agora."
const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

const memoryInput = {
    title: z.string().trim().min(1).max(200).describe("Título curto do aprendizado"),
    text: z.string().trim().min(1).max(8_000).describe("O aprendizado, em uma ou poucas frases (vale para todas as campanhas)"),
}

async function store() {
    const { globalMemoriesFor, OpexGlobalMemoriesUnavailableError } = await import("@/features/engramind/server/global-memories")
    return { memories: globalMemoriesFor("maddox", MADDOX_GLOBAL_CHANNEL, UNAVAILABLE), UnavailableError: OpexGlobalMemoriesUnavailableError }
}

async function guarded<T>(run: (memories: Awaited<ReturnType<typeof store>>["memories"]) => Promise<T>): Promise<T> {
    const { memories, UnavailableError } = await store()
    try {
        return await run(memories)
    } catch (error) {
        if (error instanceof UnavailableError) throw new DomainError(409, error.message, "MEMORIES_UNAVAILABLE")
        throw error
    }
}

export function registerMemoryTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId

    registerCampaignTool(server, context, "list_maddox_memories", { description: "Lista as memórias globais do Maddox (aprendizados que valem em todas as campanhas).", input: {}, readOnly: true }, async () => ({ items: await guarded((memories) => memories.list()) }))

    registerCampaignTool(
        server,
        context,
        "search_maddox_memories",
        { description: "Busca nas memórias globais do Maddox (título e texto, sem diferenciar acentos e maiúsculas).", input: { q: z.string().trim().min(2).max(100).describe("Termo da busca") }, readOnly: true },
        async ({ q }) => {
            const wanted = fold(q)
            const all = await guarded((memories) => memories.list())
            return { items: all.filter((memory) => fold(`${memory.title}\n${memory.text}`).includes(wanted)) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "save_maddox_memory",
        { description: "Grava uma memória global do Maddox: um aprendizado entre campanhas (estilo, regra da mesa, o que funcionou). Para o que é só desta campanha, use save_memory na tarefa do mestre.", input: memoryInput },
        async ({ title, text }) => guarded((memories) => memories.create({ title, text }, userId)),
    )

    registerCampaignTool(
        server,
        context,
        "update_maddox_memory",
        { description: "Reescreve uma memória global do Maddox (id de list_maddox_memories).", input: { memoryId: z.string().trim().min(1).max(100).describe("Id da memória"), ...memoryInput } },
        async ({ memoryId, title, text }) => guarded((memories) => memories.update(memoryId, { title, text }, userId)),
    )
}

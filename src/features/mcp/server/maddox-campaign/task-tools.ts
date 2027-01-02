import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { Types } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { MADDOX_HARNESS_TASK_LABELS, MADDOX_HARNESS_TEXT_MAX } from "@/features/maddox/constants"
import type { IMaddoxHarnessTask } from "@/features/maddox/models"
import { MADDOX_NARRATOR_TOOLS, narratorToolEnabled, type MaddoxMasterTool, type MaddoxNarratorToolOptions } from "@/features/maddox/server/master-tools"
import { MADDOX_CATALOG_TOOLS, type MaddoxCatalogTool } from "@/features/maddox/server/catalog-tools"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { campaignIdField, taskIdField, waitSecondsField } from "./schemas"

/**
 * Tarefas do mestre pelo terminal (DND-28): com a campanha no motor `harness`, a IA deste terminal é o mestre. Cada geração
 * do mestre vira uma tarefa com lease curto (`taskId`), as mesmas instruções do Maddox do servidor e as ferramentas do
 * narrador e do catálogo — todas com `campaignId` e `taskId` obrigatórios. Rolagens e regras continuam no servidor.
 */

const SUBMIT_FOR: Record<string, string> = {
    narration: "submit_narration",
    continuation: "submit_narration",
    answer: "answer_question",
    "rest-exchange": "answer_question",
}

async function assertHarness(campaignId: string): Promise<void> {
    const { MaddoxCampaignModel } = await import("@/features/maddox/models")
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("masterEngine rigor").lean<{ masterEngine?: string | null; rigor: import("@/features/maddox/constants").MaddoxRigorLevel }>()
    if (campaign?.masterEngine !== "harness")
        throw new DomainError(409, "Esta campanha está com o Maddox do servidor como mestre: as ferramentas de mestre só valem com o mestre no terminal. Use `take_master_seat` para assumir.", "MASTER_ENGINE_SERVER")
    const { loadMaddoxSettings, maddoxAvailability } = await import("@/features/maddox/server/settings")
    const { settings } = await loadMaddoxSettings()
    const availability = await maddoxAvailability(settings, campaign.rigor)
    if (!availability.available) throw new DomainError(409, availability.reason ?? 'O "Agente Maddox" não está disponível. Fale com um administrador.', "MADDOX_UNAVAILABLE")
}

/** Ferramentas habilitadas nesta tarefa (nomes). */
function enabledTools(task: Pick<IMaddoxHarnessTask, "tools">): string[] {
    const catalog = MADDOX_CATALOG_TOOLS.map((tool) => tool.name)
    if (!task.tools?.narrator) return catalog
    const flags = (task.tools.flags ?? {}) as MaddoxNarratorToolOptions
    return [...MADDOX_NARRATOR_TOOLS.filter((tool) => narratorToolEnabled(tool.name, flags)).map((tool) => tool.name), ...catalog]
}

function taskView(task: IMaddoxHarnessTask) {
    const submitWith = SUBMIT_FOR[task.kind] ?? "submit_task_result"
    return {
        taskId: task.taskId,
        kind: task.kind,
        label: MADDOX_HARNESS_TASK_LABELS[task.kind],
        title: task.title,
        turnNumber: task.turnNumber,
        output: task.output,
        submitWith,
        ...(task.jsonHint ? { jsonHint: task.jsonHint } : {}),
        tools: enabledTools(task),
        leaseUntil: task.leaseUntil ? new Date(task.leaseUntil).toISOString() : null,
        how: `Você é o mestre. Siga as instruções, use as ferramentas listadas (sempre com campaignId e taskId) e envie o resultado com \`${submitWith}\`. Cada chamada com este taskId renova o lease de 2 minutos.`,
        instructions: task.instructions,
        prompt: task.prompt,
    }
}

/** Auditoria `CampanhaMaddox` de uma mutação do mestre pelo terminal (a origem MCP entra pelo `recordAudit`). */
async function auditMaster(context: CampaignMcpContext, campaignId: string, task: Pick<IMaddoxHarnessTask, "kind" | "turnNumber" | "_id">, action: string, extra: Record<string, unknown>): Promise<void> {
    const [{ AcaoAuditoria, recordAudit }, { MADDOX_CAMPAIGN_AUDIT_ENTITY }] = await Promise.all([import("@/lib/db"), import("@/features/maddox/constants")])
    await recordAudit({ userId: context.auth.userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, depois: { mestre: "terminal", acao: action, tarefa: String(task._id), tipo: task.kind, turno: task.turnNumber, ...extra } })
}

export function registerTaskTools(server: McpServer, context: CampaignMcpContext): void {
    const tasks = () => import("@/features/maddox/server/harness-tasks")

    registerCampaignTool(
        server,
        context,
        "get_master_task",
        {
            description:
                "Pega a próxima tarefa do mestre (narrar o turno, continuar com o resultado dos testes ou do combate, responder à conversa com o mestre, avaliar trocas do descanso, preparar a ficha para o combate…). Devolve as instruções completas do Maddox, o texto da tarefa (acontecimentos, declarações, dicas do servidor, decisões dos Personagens Opex) e as ferramentas habilitadas. O `taskId` é o seu lease (2 minutos, renovado a cada chamada com ele): outro terminal recebe `MASTER_TASK_TAKEN`. Passe `taskId` para reler a sua tarefa. Sem tarefa: `NO_MASTER_TASK` (use `waitSeconds` para esperar até 60 s). Se você ficar 10 minutos sem chamar nada com uma tarefa aberta, o Maddox do servidor assume a campanha.",
            input: { campaignId: campaignIdField, taskId: taskIdField.optional(), waitSeconds: waitSecondsField },
        },
        async ({ campaignId, taskId, waitSeconds }) => {
            const service = await tasks()
            // Reler a própria tarefa: o lease decide (`TASK_EXPIRED` depois de uma reversão).
            if (taskId) {
                const own = await service.touchHarnessTask(campaignId, taskId)
                // Lease válido: a tarefa só segue com o Maddox disponível (`MADDOX_UNAVAILABLE`).
                await assertHarness(campaignId)
                return taskView(own)
            }
            await assertHarness(campaignId)
            let task = await service.leaseNextHarnessTask(campaignId)
            if (!task && waitSeconds) {
                const { subscribeCampaignChange } = await import("@/features/maddox/server/game-waiters")
                const deadline = Date.now() + waitSeconds * 1000
                while (!task && Date.now() < deadline) {
                    const left = Math.ceil((deadline - Date.now()) / 1000)
                    if (left <= 0) break
                    // Inscreve antes de reler: uma tarefa criada entre a leitura e a espera não se perde.
                    const change = subscribeCampaignChange(campaignId, left)
                    task = await service.leaseNextHarnessTask(campaignId)
                    if (task) {
                        change.cancel()
                        break
                    }
                    if (!(await change.promise)) break
                    task = await service.leaseNextHarnessTask(campaignId)
                }
            }
            if (!task) throw new DomainError(404, "Não há tarefa do mestre aberta agora. Acompanhe a mesa com get_game (ou espere com waitSeconds).", "NO_MASTER_TASK")
            return taskView(task)
        },
    )

    const content = z.string().max(MADDOX_HARNESS_TEXT_MAX).describe("O texto final (Markdown; cite entidades do catálogo como nas instruções)")
    const submit = (name: string, via: "narration" | "answer" | "result", description: string, schema: z.ZodString) =>
        registerCampaignTool(server, context, name, { description, input: { campaignId: campaignIdField, taskId: taskIdField, content: schema } }, async ({ campaignId, taskId, content: text }) => {
            // Primeiro o lease (depois de uma reversão, o envio da tarefa antiga recebe `TASK_EXPIRED`); com a tarefa válida,
            // o Maddox precisa estar disponível antes de aceitar o resultado (`MADDOX_UNAVAILABLE`).
            const service = await tasks()
            await service.touchHarnessTask(campaignId, taskId)
            await assertHarness(campaignId)
            const task = await service.submitHarnessTask(campaignId, taskId, text, via)
            await auditMaster(context, campaignId, task, `envio (${via})`, { chars: text.length })
            return { ok: true, kind: task.kind, next: "O servidor grava e segue a mesa pelo mesmo fluxo do Maddox. Acompanhe com get_game ou pegue a próxima tarefa com get_master_task." }
        })
    submit("submit_narration", "narration", "Envia a narração da tarefa (`narration`/`continuation`): ela é gravada na mesa, aparece para todos (web e terminal) e o turno segue pelo mesmo fluxo do Maddox do servidor (testes pedidos viram cards; sem testes, abre o turno dos jogadores ou a vez do combate).", content.min(1))
    submit("answer_question", "answer", "Envia a resposta da tarefa `answer` (conversa com o mestre, lembrete, pergunta de Personagem Opex) ou `rest-exchange`. Não muda o turno. Na conversa resolvida só por uma correção gravada, o texto pode ficar vazio.", content)
    submit("submit_task_result", "result", "Envia o resultado JSON de uma tarefa auxiliar do mestre (preparação do combate, ajuste, descanso, marco de nível, troca de magia, ajuste de ficha). O servidor valida: JSON inválido volta com o erro e a tarefa continua aberta.", content.min(2))

    for (const tool of MADDOX_NARRATOR_TOOLS) registerNarratorTool(server, context, tool)
    for (const tool of MADDOX_CATALOG_TOOLS) registerCatalogTool(server, context, tool)
}

function registerNarratorTool(server: McpServer, context: CampaignMcpContext, tool: MaddoxMasterTool): void {
    registerCampaignTool(
        server,
        context,
        tool.name,
        {
            description: `[Mestre] ${tool.description} Só dentro de uma tarefa do mestre: envie \`campaignId\` e \`taskId\`.`,
            input: { campaignId: campaignIdField, taskId: taskIdField, ...tool.input.shape },
            readOnly: tool.readOnly,
        },
        async ({ campaignId, taskId, ...input }) => {
            const task = await (await import("@/features/maddox/server/harness-tasks")).touchHarnessTask(campaignId, String(taskId))
            await assertHarness(campaignId)
            if (!task.tools?.narrator || !narratorToolEnabled(tool.name, (task.tools.flags ?? {}) as MaddoxNarratorToolOptions))
                throw new DomainError(409, `A ferramenta \`${tool.name}\` não vale nesta tarefa (${MADDOX_HARNESS_TASK_LABELS[task.kind]}). Use só as listadas em \`tools\` de get_master_task.`, "TOOL_NOT_AVAILABLE")
            const { isActiveMaddoxJob } = await import("@/features/maddox/server/game-live")
            if (!task.jobId || !isActiveMaddoxJob(campaignId, task.jobId)) throw new DomainError(409, "Esta tarefa do mestre não vale mais. Chame get_master_task.", "TASK_EXPIRED")
            const { runMaddoxTool } = await import("@/features/maddox/server/master-tools")
            const output = await runMaddoxTool(tool, { campaignId: new Types.ObjectId(campaignId), turnNumber: task.turnNumber, jobId: task.jobId, personal: true }, input)
            // Mutações do mestre pelo terminal entram na trilha da campanha (com `via: "mcp"` e o token mascarado).
            if (!tool.readOnly) await auditMaster(context, campaignId, task, tool.name, { input })
            return output
        },
    )
}

function registerCatalogTool(server: McpServer, context: CampaignMcpContext, tool: MaddoxCatalogTool): void {
    registerCampaignTool(
        server,
        context,
        tool.name,
        {
            description: `[Mestre] ${tool.description} Só dentro de uma tarefa do mestre: envie \`campaignId\` e \`taskId\` (a leitura entra como fonte da tarefa).`,
            input: { campaignId: campaignIdField, taskId: taskIdField, ...tool.input.shape },
            readOnly: true,
        },
        async ({ campaignId, taskId, ...input }) => {
            const task = await (await import("@/features/maddox/server/harness-tasks")).touchHarnessTask(campaignId, String(taskId))
            await assertHarness(campaignId)
            const [{ runCatalogTool }, { catalogRunLog, recordCatalogToolResult }] = await Promise.all([import("@/features/maddox/server/catalog-tools"), import("@/features/maddox/server/catalog-reads")])
            const runLog = task.tools?.catalogRunId ? catalogRunLog(task.tools.catalogRunId) : null
            try {
                const output = await runCatalogTool(tool, input)
                if (runLog) recordCatalogToolResult(runLog, output)
                return output
            } catch (error) {
                if (runLog) runLog.failures += 1
                throw error
            }
        },
    )
}

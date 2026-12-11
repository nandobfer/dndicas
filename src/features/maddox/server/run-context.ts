import { AsyncLocalStorage } from "node:async_hooks"
import { withoutAuditOrigin } from "@/lib/db/audit-origin"

/**
 * Contexto de execução do Maddox (DND-28) — SOMENTE servidor. Diz a uma geração do mestre se ela pode virar tarefa do
 * terminal (`maddoxGenerate`):
 *
 * - **segundo plano**: um job da fila da campanha (`enqueueMaddoxJob`) ou uma execução fora da requisição
 *   (`runOpexOnce`). Só nele a geração espera o harness, sem segurar uma requisição HTTP;
 * - **chamada do terminal**: a ferramenta do MCP `dndicas-campanhas` que está rodando. Uma geração disparada dentro
 *   dela (ex.: a avaliação do marco dentro de `evaluate_level_milestone`) nunca espera o harness — ele está parado
 *   esperando a própria chamada terminar.
 */

export interface MaddoxRunContext {
    /** Job da fila (`null` = execução em segundo plano fora da fila). */
    jobId: string | null
    campaignId: string | null
}

const globalStore = globalThis as unknown as { __maddoxRunContext?: AsyncLocalStorage<MaddoxRunContext>; __maddoxMcpCall?: AsyncLocalStorage<{ userId: string }> }
const background: AsyncLocalStorage<MaddoxRunContext> = (globalStore.__maddoxRunContext ??= new AsyncLocalStorage())
const mcpCall: AsyncLocalStorage<{ userId: string }> = (globalStore.__maddoxMcpCall ??= new AsyncLocalStorage())

/**
 * Roda `work` marcado como segundo plano (job da fila ou execução avulsa). Sai do contexto da chamada do terminal: o job
 * enfileirado por uma ferramenta do MCP (ex.: `declare_action` que fecha o turno) roda depois dela e pode esperar o harness.
 */
export function runInBackground<T>(context: MaddoxRunContext, work: () => T): T {
    return withoutAuditOrigin(() => mcpCall.exit(() => background.run(context, work)))
}

/** Roda `work` marcado como chamada de uma ferramenta do MCP das campanhas. */
export function runInMcpCall<T>(userId: string, work: () => T): T {
    return background.exit(() => mcpCall.run({ userId }, work))
}

const harnessJobs: Set<string> = ((globalThis as unknown as { __maddoxHarnessJobs?: Set<string> }).__maddoxHarnessJobs ??= new Set())

/** O job recebeu um resultado do terminal (o fim dele conclui as tarefas aceitas). */
export const markHarnessJob = (jobId: string) => void harnessJobs.add(jobId)
/** Consome a marca do job (`true` = ele recebeu resultado do terminal). */
export const takeHarnessJob = (jobId: string) => harnessJobs.delete(jobId)

export function backgroundContext(): MaddoxRunContext | null {
    return background.getStore() ?? null
}

export function insideMcpCall(): boolean {
    return Boolean(mcpCall.getStore())
}

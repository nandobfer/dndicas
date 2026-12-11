import { Types } from "mongoose"
import { loggerFor } from "@/lib/logger"
import { MaddoxCampaignModel, MaddoxHarnessTaskModel, type IMaddoxCampaign, type IMaddoxHarnessTask } from "../models"
import { harnessDeadline, isHarnessTaskLive, revertToServer } from "./harness-tasks"

/**
 * Recuperação das tarefas do mestre pelo terminal (DND-28). O resolvedor da espera vive só na memória do processo: depois
 * de um deploy ou reinício, a tarefa aberta fica sem job. Esta rotina, idempotente, roda ao subir o servidor, na rotina
 * interna `maddox-harness-tasks` (a cada minuto) e na leitura da mesa (no máximo a cada 15 s por campanha):
 *
 * - tarefa aberta sem job vivo → `expired` (a retomada do turno do mestre ou da preparação recria a tarefa);
 * - lease vencido → a tarefa volta a ficar livre;
 * - prazo da reversão vencido com tarefa aberta → a campanha volta ao Maddox do servidor.
 */

const log = loggerFor({ module: "maddox", feature: "harness-recovery" })
const THROTTLE_MS = 15_000
const OPEN = ["pending", "leased"] as const

const lastRecovery = ((globalThis as unknown as { __maddoxHarnessRecovery?: Map<string, number> }).__maddoxHarnessRecovery ??= new Map<string, number>())

type TaskDoc = Pick<IMaddoxHarnessTask, "_id" | "campaignId" | "status" | "leaseUntil" | "createdAt">

async function recoverTasks(tasks: readonly TaskDoc[]): Promise<{ expired: number; released: number; reverted: number }> {
    let expired = 0
    let released = 0
    let reverted = 0
    const now = Date.now()
    const live: TaskDoc[] = []
    for (const task of tasks) {
        if (!isHarnessTaskLive(String(task._id))) {
            const updated = await MaddoxHarnessTaskModel.updateOne({ _id: task._id, status: { $in: [...OPEN] } }, { $set: { status: "expired", taskId: null, leaseUntil: null, finishedAt: new Date() } })
            expired += updated.modifiedCount
            continue
        }
        if (task.status === "leased" && task.leaseUntil && new Date(task.leaseUntil).getTime() < now) {
            const updated = await MaddoxHarnessTaskModel.updateOne({ _id: task._id, status: "leased", leaseUntil: { $lt: new Date(now) } }, { $set: { status: "pending", taskId: null, leasedAt: null, leaseUntil: null } })
            released += updated.modifiedCount
        }
        live.push(task)
    }
    const campaignIds = [...new Set(live.map((task) => String(task.campaignId)))]
    if (campaignIds.length) {
        const campaigns = await MaddoxCampaignModel.find({ _id: { $in: campaignIds.map((id) => new Types.ObjectId(id)) }, masterEngine: "harness" })
            .select("ownerId masterEngine masterSeat")
            .lean<Pick<IMaddoxCampaign, "_id" | "ownerId" | "masterEngine" | "masterSeat">[]>()
        for (const campaign of campaigns) {
            const oldest = live.filter((task) => String(task.campaignId) === String(campaign._id)).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())[0]
            // Condicional ao sinal lido aqui: uma chamada do terminal gravada no meio mantém a tarefa com ele.
            if (oldest && now > harnessDeadline(campaign.masterSeat, oldest.createdAt) && (await revertToServer(String(campaign._id), "idle", campaign.masterSeat?.lastSeenAt ?? null))) reverted += 1
        }
    }
    return { expired, released, reverted }
}

/** Todas as campanhas com tarefa aberta. A falha de uma não para as outras (cada passo é condicional). */
export async function recoverHarnessTasks(): Promise<{ expired: number; released: number; reverted: number }> {
    const tasks = await MaddoxHarnessTaskModel.find({ status: { $in: [...OPEN] } }).select("campaignId status leaseUntil createdAt").lean<TaskDoc[]>()
    if (!tasks.length) return { expired: 0, released: 0, reverted: 0 }
    const result = await recoverTasks(tasks)
    if (result.expired || result.reverted) log.info(result, "[maddox] tarefas do mestre pelo terminal recuperadas")
    return result
}

/** Leitura da mesa: recupera as tarefas da campanha, no máximo uma vez por intervalo. Nunca lança. */
export async function recoverCampaignHarnessTasks(campaignId: Types.ObjectId, now: number = Date.now()): Promise<void> {
    const key = String(campaignId)
    const last = lastRecovery.get(key)
    if (last !== undefined && now - last < THROTTLE_MS) return
    lastRecovery.set(key, now)
    try {
        const tasks = await MaddoxHarnessTaskModel.find({ campaignId, status: { $in: [...OPEN] } }).select("campaignId status leaseUntil createdAt").lean<TaskDoc[]>()
        if (tasks.length) await recoverTasks(tasks)
    } catch (error) {
        log.warn({ campaignId: key, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao recuperar as tarefas do terminal na leitura da mesa")
    }
}

/** Testes: esquece o intervalo das leituras. */
export function resetHarnessRecoveryThrottle(): void {
    lastRecovery.clear()
}

/** Rotina `maddox-harness-tasks`: o resumo vai para Crons. */
export async function runHarnessTaskRecovery(): Promise<string> {
    const { expired, released, reverted } = await recoverHarnessTasks()
    return `${expired} tarefa(s) expirada(s) · ${released} lease(s) liberado(s) · ${reverted} campanha(s) de volta ao servidor`
}

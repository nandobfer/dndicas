import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { MADDOX_CAMPAIGN_AUDIT_ENTITY, MADDOX_HARNESS_IDLE_MS, MADDOX_HARNESS_LEASE_MS, MADDOX_HARNESS_POLL_MS, MADDOX_HARNESS_TASK_LABELS, type MaddoxHarnessTaskKind } from "../constants"
import { MaddoxCampaignModel, MaddoxHarnessTaskModel, type IMaddoxCampaign, type IMaddoxHarnessTask } from "../models"
import { notifyCampaignWaiters } from "./game-waiters"
import { markHarnessJob } from "./run-context"

/**
 * Tarefas do mestre pelo terminal (DND-28) — SOMENTE servidor. Numa campanha `masterEngine: "harness"`, uma geração do
 * mestre (narração, resposta, avaliação auxiliar) que roda em segundo plano vira tarefa: o job grava a tarefa, espera o
 * harness do dono arrendá-la (`get_master_task`) e enviar o resultado, e segue com ele pelo mesmo caminho do Maddox do
 * servidor. Sem nenhuma chamada do terminal por `MADDOX_HARNESS_IDLE_MS` (prazo contado do último sinal ou da criação da
 * tarefa, o que for mais recente), a campanha volta ao Maddox do servidor e a geração cai nele.
 *
 * O resolvedor da espera vive em memória (processo único); o documento é a fonte da retomada: tarefa aberta sem
 * resolvedor (processo reiniciado) expira em `recoverHarnessTasks`, e a retomada do turno recria a tarefa.
 */

const log = loggerFor({ module: "maddox", feature: "harness-tasks" })

/** A campanha voltou ao Maddox do servidor (prazo vencido ou o dono saiu do assento): a geração cai no servidor. */
export class HarnessRevertedError extends Error {
    constructor(message = "O mestre do terminal não respondeu: o Maddox do servidor assumiu.") {
        super(message)
        this.name = "HarnessRevertedError"
    }
}

/** O job que esperava a tarefa foi interrompido (reinício da campanha). */
export class HarnessAbortedError extends Error {
    constructor() {
        super("geração interrompida: a campanha foi reiniciada")
        this.name = "HarnessAbortedError"
    }
}

interface Waiter {
    campaignId: string
    resolve(text: string): void
    reject(error: Error): void
    validate?: (text: string) => string | null
}

const globalRef = globalThis as typeof globalThis & { __maddoxHarnessWaiters?: Map<string, Waiter> }
const waiters: Map<string, Waiter> = (globalRef.__maddoxHarnessWaiters ??= new Map())

export interface HarnessTaskSpec {
    kind: MaddoxHarnessTaskKind
    title: string
    instructions: string
    prompt: string
    output: "markdown" | "json"
    jsonHint?: string | null
    /** Ferramentas do narrador habilitadas (flags do `buildMaddoxAiTools`); ausente = sem ferramentas do narrador. */
    flags?: Record<string, unknown> | null
    /** Registro das leituras do catálogo (DND-49/51): as consultas do harness entram nele. */
    catalogRunId?: string | null
    jobId: string | null
    turnNumber: number
    signal?: AbortSignal | null
    /** Conferência do resultado antes de aceitar (mensagem pt-BR = recusado, a tarefa continua aberta). */
    validate?: (text: string) => string | null
    /**
     * Teto da espera desta tarefa (ex.: o vigia da preparação do combate). Passado, a tarefa expira e a geração cai no
     * servidor (`HarnessRevertedError`), sem tirar o mestre do terminal.
     */
    maxWaitMs?: number | null
    /** Identidade estável da narração na mesa (ver `IMaddoxHarnessTask.slot`): a retomada reaproveita por ela. */
    slot?: string | null
}

type SeatDoc = Pick<IMaddoxCampaign, "_id" | "ownerId" | "masterEngine" | "masterSeat">

/** Prazo da reversão: último sinal do terminal ou a criação da tarefa (o mais recente) + `MADDOX_HARNESS_IDLE_MS`. */
export function harnessDeadline(seat: SeatDoc["masterSeat"], createdAt: Date): number {
    const lastSeen = seat?.lastSeenAt ? new Date(seat.lastSeenAt).getTime() : 0
    return Math.max(lastSeen, new Date(createdAt).getTime()) + MADDOX_HARNESS_IDLE_MS
}

const finish = (status: "accepted" | "done" | "reverted" | "expired", extra: Record<string, unknown> = {}) => ({ $set: { status, taskId: null, leaseUntil: null, finishedAt: new Date(), ...extra } })

async function publish(campaignId: string): Promise<void> {
    notifyCampaignWaiters(campaignId)
    try {
        const { publishGameChanged } = await import("./game")
        await publishGameChanged(new Types.ObjectId(campaignId))
    } catch (error) {
        log.warn({ campaignId, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao avisar a mesa da tarefa do terminal")
    }
}

/**
 * Cria a tarefa e espera o resultado do terminal. Rejeita com `HarnessRevertedError` (quem chama gera pelo servidor) ou
 * `HarnessAbortedError` (job interrompido).
 */
export async function runHarnessTask(campaignId: string, spec: HarnessTaskSpec): Promise<string> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("ownerId masterEngine masterSeat").lean<SeatDoc>()
    if (!campaign || campaign.masterEngine !== "harness") throw new HarnessRevertedError("A campanha não está com o mestre no terminal.")
    if (spec.signal?.aborted) throw new HarnessAbortedError()
    // Resultado já aceito para exatamente esta tarefa (mesmas instruções e texto) cujo job não chegou a gravá-lo
    // (reinício do processo ou falha depois do envio): a retomada usa o mesmo resultado, sem pedir de novo ao terminal.
    const reused = await reuseAcceptedResult(campaign._id, spec)
    if (reused !== null) return reused
    // Quem espera é registrado antes de a tarefa existir no banco: uma leitura do terminal entre a gravação e o registro a
    // trataria como órfã (sem job vivo) e a expiraria, deixando a mesa parada.
    const _id = new Types.ObjectId()
    const id = String(_id)
    const result = new Promise<string>((resolve, reject) => {
        waiters.set(id, { campaignId, resolve, reject, validate: spec.validate })
    })
    // A tarefa pode ser encerrada antes de a espera começar: a rejeição é tratada no `Promise.race` abaixo.
    result.catch(() => undefined)
    const doc = await MaddoxHarnessTaskModel.create({
        _id,
        campaignId: campaign._id,
        assigneeUserId: campaign.masterSeat?.userId ?? campaign.ownerId,
        kind: spec.kind,
        jobId: spec.jobId,
        turnNumber: spec.turnNumber,
        title: spec.title,
        instructions: spec.instructions,
        prompt: spec.prompt,
        output: spec.output,
        jsonHint: spec.jsonHint ?? null,
        slot: spec.slot ?? null,
        tools: { flags: spec.flags ?? {}, catalogRunId: spec.catalogRunId ?? null, narrator: Boolean(spec.flags) },
        status: "pending",
    }).catch((error: unknown) => {
        waiters.delete(id)
        throw error
    })
    log.info({ campaignId, kind: spec.kind, task: id, turnNumber: spec.turnNumber }, "[maddox] tarefa do mestre entregue ao terminal")
    void publish(campaignId)
    let timer: ReturnType<typeof setInterval> | null = null
    let onAbort: (() => void) | null = null
    const watch = new Promise<never>((_, reject) => {
        const check = async () => {
            try {
                const current = await MaddoxCampaignModel.findById(campaignId).select("ownerId masterEngine masterSeat").lean<SeatDoc>()
                if (!waiters.has(id)) return
                if (!current || current.masterEngine !== "harness") {
                    await settle(id, "reverted")
                    reject(new HarnessRevertedError())
                    return
                }
                if (Date.now() > harnessDeadline(current.masterSeat, doc.createdAt)) {
                    // Condicional ao sinal observado: um sinal novo do terminal no meio mantém a tarefa com ele.
                    if (await revertToServer(campaignId, "idle", current.masterSeat?.lastSeenAt ?? null)) reject(new HarnessRevertedError())
                    return
                }
                if (spec.maxWaitMs && Date.now() - new Date(doc.createdAt).getTime() > spec.maxWaitMs) {
                    log.warn({ campaignId, task: id, kind: spec.kind }, "[maddox] tarefa do terminal passou do teto: o Maddox do servidor gera esta")
                    await settle(id, "expired", "reverted")
                    reject(new HarnessRevertedError("O terminal demorou demais nesta tarefa: o Maddox do servidor a fez."))
                }
            } catch (error) {
                log.warn({ campaignId, task: id, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao conferir o prazo da tarefa do terminal")
            }
        }
        timer = setInterval(() => void check(), MADDOX_HARNESS_POLL_MS)
        timer.unref?.()
        if (spec.signal) {
            onAbort = () => {
                void settle(id, "expired")
                reject(new HarnessAbortedError())
            }
            // Interrompido durante a gravação: o evento já passou.
            if (spec.signal.aborted) onAbort()
            else spec.signal.addEventListener("abort", onAbort, { once: true })
        }
    })
    try {
        return await Promise.race([result, watch])
    } finally {
        if (timer) clearInterval(timer)
        if (spec.signal && onAbort) spec.signal.removeEventListener("abort", onAbort)
        waiters.delete(id)
    }
}

/** Encerra a tarefa (sem resultado) e solta quem espera. Idempotente. */
async function settle(id: string, status: "reverted" | "expired", outcome: "reverted" | "aborted" = status === "reverted" ? "reverted" : "aborted"): Promise<void> {
    const waiter = waiters.get(id)
    waiters.delete(id)
    await MaddoxHarnessTaskModel.updateOne({ _id: id, status: { $in: ["pending", "leased"] } }, finish(status)).catch(() => undefined)
    if (waiter) {
        waiter.reject(outcome === "reverted" ? new HarnessRevertedError() : new HarnessAbortedError())
        notifyCampaignWaiters(waiter.campaignId)
    }
}

/**
 * Volta a campanha ao Maddox do servidor (prazo vencido, `reason = "idle"`) e solta todas as tarefas abertas dela: cada
 * job em espera gera pelo servidor. Auditada. Idempotente: só a primeira chamada grava.
 *
 * `observedLastSeen` (o sinal do terminal lido quando o prazo foi conferido): a reversão só acontece se o sinal ainda for
 * esse — uma chamada do terminal no meio renova o prazo e a tarefa continua com ele (`false`).
 */
export async function revertToServer(campaignId: string, reason: string, observedLastSeen: Date | null): Promise<boolean> {
    const now = new Date()
    const seatFilter = { "masterSeat.lastSeenAt": observedLastSeen }
    const reverted = await MaddoxCampaignModel.updateOne({ _id: campaignId, masterEngine: "harness", ...seatFilter }, { $set: { masterEngine: "server", "masterSeat.revertedAt": now, "masterSeat.revertReason": reason } })
    if (reverted.modifiedCount === 0) {
        // O sinal mudou e a campanha segue no terminal: nada a soltar.
        const current = await MaddoxCampaignModel.findById(campaignId).select("masterEngine").lean<{ masterEngine?: string | null }>()
        if (current?.masterEngine === "harness") return false
    }
    const open = await MaddoxHarnessTaskModel.find({ campaignId: new Types.ObjectId(campaignId), status: { $in: ["pending", "leased"] } }).select("_id").lean<{ _id: Types.ObjectId }[]>()
    for (const task of open) await settle(String(task._id), "reverted")
    if (reverted.modifiedCount === 0) return false
    log.warn({ campaignId, reason, tasks: open.length }, "[maddox] mestre do terminal ausente: a campanha voltou ao Maddox do servidor")
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("ownerId").lean<{ ownerId: string }>()
    await recordAudit({ userId: "system", entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, antes: { masterEngine: "harness" }, depois: { masterEngine: "server", reason, owner: campaign?.ownerId ?? null } })
    await publish(campaignId)
    return true
}

/**
 * Antes de renovar o sinal do terminal (DND-28): se uma tarefa aberta já passou do prazo, a reversão acontece agora — a
 * primeira chamada depois do prazo não devolve a tarefa ao terminal. Devolve `true` quando reverteu.
 */
export async function enforceHarnessDeadline(campaignId: string, now = Date.now()): Promise<boolean> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("ownerId masterEngine masterSeat").lean<SeatDoc>()
    if (campaign?.masterEngine !== "harness") return false
    const open = await MaddoxHarnessTaskModel.find({ campaignId: campaign._id, status: { $in: ["pending", "leased"] } })
        .sort({ createdAt: 1 })
        .select("_id createdAt")
        .lean<{ _id: Types.ObjectId; createdAt: Date }[]>()
    const live = open.find((task) => waiters.has(String(task._id)))
    if (!live || now <= harnessDeadline(campaign.masterSeat, live.createdAt)) return false
    return revertToServer(campaignId, "idle", campaign.masterSeat?.lastSeenAt ?? null)
}

/** Tarefas com lease vencido voltam a ficar livres (o `taskId` antigo deixa de valer). */
async function releaseExpiredLeases(campaignId: Types.ObjectId): Promise<void> {
    await MaddoxHarnessTaskModel.updateMany({ campaignId, status: "leased", leaseUntil: { $lt: new Date() } }, { $set: { status: "pending", taskId: null, leasedAt: null, leaseUntil: null } })
}

/** Tarefa aberta (com resolvedor vivo), sem lease, da campanha. */
export async function hasOpenHarnessTask(campaignId: string): Promise<{ kind: MaddoxHarnessTaskKind; createdAt: Date; leased: boolean } | null> {
    const docs = await MaddoxHarnessTaskModel.find({ campaignId: new Types.ObjectId(campaignId), status: { $in: ["pending", "leased"] } })
        .sort({ createdAt: 1 })
        .select("kind createdAt status leaseUntil")
        .lean<Pick<IMaddoxHarnessTask, "_id" | "kind" | "createdAt" | "status" | "leaseUntil">[]>()
    const live = docs.find((doc) => waiters.has(String(doc._id)))
    if (!live) return null
    return { kind: live.kind, createdAt: live.createdAt, leased: live.status === "leased" && Boolean(live.leaseUntil && new Date(live.leaseUntil).getTime() > Date.now()) }
}

/**
 * Arrenda a próxima tarefa livre (lease curto): o `taskId` novo só vai a quem arrendou. Com outra tarefa arrendada e o
 * lease valendo, 409 `MASTER_TASK_TAKEN` (outro terminal está nela). `null` = nenhuma tarefa aberta.
 */
export async function leaseNextHarnessTask(campaignId: string): Promise<IMaddoxHarnessTask | null> {
    const _id = new Types.ObjectId(campaignId)
    await releaseExpiredLeases(_id)
    for (let attempt = 0; attempt < 10; attempt++) {
        const taken = await MaddoxHarnessTaskModel.exists({ campaignId: _id, status: "leased" })
        if (taken) throw new DomainError(409, "Outro terminal já está com a tarefa do mestre desta campanha. Use o `taskId` que ele recebeu, ou espere o lease vencer (2 minutos sem chamadas).", "MASTER_TASK_TAKEN")
        const now = new Date()
        const doc = await MaddoxHarnessTaskModel.findOneAndUpdate(
            { campaignId: _id, status: "pending" },
            { $set: { status: "leased", taskId: randomUUID(), leasedAt: now, leaseUntil: new Date(now.getTime() + MADDOX_HARNESS_LEASE_MS) } },
            { sort: { createdAt: 1 }, returnDocument: "after" },
        ).lean<IMaddoxHarnessTask>()
        if (!doc) return null
        // Tarefa sem job vivo (processo reiniciado): expira e tenta a próxima.
        if (!waiters.has(String(doc._id))) {
            await MaddoxHarnessTaskModel.updateOne({ _id: doc._id }, finish("expired"))
            continue
        }
        return doc
    }
    return null
}

const expired = () => new DomainError(409, "Esta tarefa do mestre não vale mais (o lease venceu, ela foi concluída ou a campanha voltou ao Maddox do servidor). Chame `get_master_task` para pegar a tarefa atual.", "TASK_EXPIRED")

/** A tarefa arrendada por este `taskId`, com o lease renovado. Lease vencido, tarefa encerrada ou de outra campanha: `TASK_EXPIRED`. */
export async function touchHarnessTask(campaignId: string, taskId: string): Promise<IMaddoxHarnessTask> {
    const _id = new Types.ObjectId(campaignId)
    const now = new Date()
    const doc = await MaddoxHarnessTaskModel.findOneAndUpdate(
        { campaignId: _id, taskId, status: "leased", leaseUntil: { $gt: now } },
        { $set: { leaseUntil: new Date(now.getTime() + MADDOX_HARNESS_LEASE_MS) } },
        { returnDocument: "after" },
    ).lean<IMaddoxHarnessTask>()
    if (!doc) {
        await releaseExpiredLeases(_id)
        throw expired()
    }
    if (!waiters.has(String(doc._id))) {
        await MaddoxHarnessTaskModel.updateOne({ _id: doc._id }, finish("expired"))
        throw expired()
    }
    return doc
}

/** Tipos de tarefa aceitos por cada ferramenta de envio. */
export const HARNESS_SUBMIT_KINDS = {
    narration: ["narration", "continuation"],
    answer: ["answer", "rest-exchange"],
    result: ["combat-prep", "combat-adjust", "combat-downed", "rest-prep", "milestone", "spell-swap", "sheet-restore"],
} as const satisfies Record<string, readonly MaddoxHarnessTaskKind[]>

export const HARNESS_SUBMIT_TOOL: Record<keyof typeof HARNESS_SUBMIT_KINDS, string> = { narration: "submit_narration", answer: "answer_question", result: "submit_task_result" }

/** Envia o resultado da tarefa arrendada: o job que esperava segue com ele. */
export async function submitHarnessTask(campaignId: string, taskId: string, text: string, via: keyof typeof HARNESS_SUBMIT_KINDS): Promise<IMaddoxHarnessTask> {
    const doc = await touchHarnessTask(campaignId, taskId)
    if (!(HARNESS_SUBMIT_KINDS[via] as readonly string[]).includes(doc.kind)) {
        const right = (Object.keys(HARNESS_SUBMIT_KINDS) as (keyof typeof HARNESS_SUBMIT_KINDS)[]).find((key) => (HARNESS_SUBMIT_KINDS[key] as readonly string[]).includes(doc.kind))
        throw new DomainError(409, `Esta tarefa é "${MADDOX_HARNESS_TASK_LABELS[doc.kind]}": envie o resultado com \`${right ? HARNESS_SUBMIT_TOOL[right] : "submit_task_result"}\`.`, "WRONG_TASK_KIND")
    }
    const waiter = waiters.get(String(doc._id))
    if (!waiter) {
        await MaddoxHarnessTaskModel.updateOne({ _id: doc._id }, finish("expired"))
        throw expired()
    }
    const problem = waiter.validate?.(text) ?? null
    if (problem) throw new DomainError(422, `Resultado recusado: ${problem} A tarefa continua aberta: corrija e envie de novo.`, "INVALID_RESULT")
    // Tarefa de um job: o resultado fica `accepted` (recuperável) até o job terminar de gravá-lo (`completeJobHarnessTasks`);
    // sem job (execução avulsa), já vale como concluído.
    const status = doc.jobId ? "accepted" : "done"
    if (doc.jobId) markHarnessJob(doc.jobId)
    // Os rascunhos que o mestre produziu na tarefa (testes, combate…) vão junto: a retomada os devolve ao job novo.
    const drafts = doc.jobId ? (await import("./game-live")).serializeJobDrafts(campaignId, doc.jobId) : null
    const saved = await MaddoxHarnessTaskModel.updateOne({ _id: doc._id, taskId, status: "leased" }, finish(status, { result: text, drafts }))
    if (saved.modifiedCount === 0) throw expired()
    waiters.delete(String(doc._id))
    waiter.resolve(text)
    notifyCampaignWaiters(campaignId)
    return doc
}

/**
 * Resultado `accepted` com as mesmas instruções e o mesmo texto, de um job que não está mais vivo: passa a pertencer ao
 * job atual (`jobId`) e é devolvido. `null` = nada a reaproveitar.
 */
async function reuseAcceptedResult(campaignId: Types.ObjectId, spec: HarnessTaskSpec): Promise<string | null> {
    // Narração: pela identidade estável na mesa (as instruções são recompostas com o estado que o próprio mestre gravou na
    // tarefa). Demais tarefas: pelas mesmas instruções e texto.
    const match = spec.slot ? { kind: { $in: NARRATION_KINDS }, slot: spec.slot } : { kind: spec.kind, turnNumber: spec.turnNumber, prompt: spec.prompt, instructions: spec.instructions }
    const candidates = await MaddoxHarnessTaskModel.find({ campaignId, status: "accepted", ...match })
        .sort({ createdAt: -1 })
        .select("_id jobId result drafts")
        .lean<{ _id: Types.ObjectId; jobId: string | null; result: string | null; drafts?: Record<string, unknown> | null }[]>()
    const { isActiveMaddoxJob, applyJobDrafts } = await import("./game-live")
    for (const candidate of candidates) {
        if (candidate.result === null || (candidate.jobId && isActiveMaddoxJob(String(campaignId), candidate.jobId))) continue
        const claimed = await MaddoxHarnessTaskModel.updateOne({ _id: candidate._id, status: "accepted", jobId: candidate.jobId }, { $set: { jobId: spec.jobId } })
        if (claimed.modifiedCount === 0) continue
        if (spec.jobId) {
            markHarnessJob(spec.jobId)
            // Os testes, o combate e os demais rascunhos do envio voltam ao job: a narração sai com os mesmos cards.
            if (candidate.drafts) applyJobDrafts(String(campaignId), spec.jobId, candidate.drafts)
        } else await MaddoxHarnessTaskModel.updateOne({ _id: candidate._id }, { $set: { status: "done" } })
        log.info({ campaignId: String(campaignId), task: String(candidate._id), kind: spec.kind }, "[maddox] resultado já aceito do terminal reaproveitado na retomada")
        return candidate.result
    }
    return null
}

/**
 * Narrações só viram concluídas quando a mensagem é gravada na mesa (`confirmHarnessNarration`), nunca pelo fim do job: o
 * turno do mestre trata a falha da gravação e o job termina normalmente.
 */
const NARRATION_KINDS: MaddoxHarnessTaskKind[] = ["narration", "continuation"]

/** O job terminou: os resultados aceitos dele (exceto narrações) viram concluídos. Nunca lança. */
export async function completeJobHarnessTasks(campaignId: string, jobId: string): Promise<void> {
    try {
        await MaddoxHarnessTaskModel.updateMany({ campaignId: new Types.ObjectId(campaignId), jobId, status: "accepted", kind: { $nin: NARRATION_KINDS } }, { $set: { status: "done" } })
    } catch (error) {
        log.warn({ campaignId, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao concluir as tarefas do terminal do job")
    }
}

/**
 * A narração aceita do terminal foi gravada na mesa (logo depois do `insertMany` do turno do mestre): só então ela vira
 * concluída. Se a gravação falhar, continua `accepted` e a retomada a reaproveita (mesmas instruções e texto), sem
 * pedir outra ao terminal. Nunca lança.
 */
export async function confirmHarnessNarration(campaignId: string, jobId: string): Promise<void> {
    try {
        await MaddoxHarnessTaskModel.updateMany({ campaignId: new Types.ObjectId(campaignId), jobId, status: "accepted", kind: { $in: NARRATION_KINDS } }, { $set: { status: "done" } })
    } catch (error) {
        log.warn({ campaignId, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao concluir as tarefas do terminal do job")
    }
}

/** Há resolvedor vivo para a tarefa (job em espera neste processo). */
export const isHarnessTaskLive = (id: string) => waiters.has(id)

/** Testes: solta todas as esperas. */
export function resetHarnessWaiters(): void {
    for (const waiter of waiters.values()) waiter.reject(new HarnessAbortedError())
    waiters.clear()
}

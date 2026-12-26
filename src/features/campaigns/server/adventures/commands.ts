import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { COPY_LIMITS as L } from "../../adventures/constants"
import type { CopyRequest, CopyRetry, ExpectedParty } from "../../adventures/schema"
import { CampaignModel } from "../../models"
import { copies, type CopyDoc } from "../../models/adventures"
import { CampaignPlanVersions } from "../../models/plan"
import { loadMaster, requireWritable, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, countResume, measurePreparation, runsCancelled } from "../preparation-telemetry"
import { originalMissing } from "./baseline"
import { byAcceptance } from "./missing"
import { auditCopy, notifyCopy } from "./notify"
import { wakeCopies } from "./wake"

const copyMissing = () => new DomainError(404, "Cópia não encontrada.", "COPY_NOT_FOUND")

/** Dono dos dois lados: quem não é não descobre nem que a campanha existe. */
export async function authorizeCopy({ sourceId, target }: Pick<CopyRequest, "sourceId" | "target">, userId: string) {
    await loadMaster(sourceId, userId)
    if (target.kind !== "existing") return
    if (target.campaignId === sourceId) throw new DomainError(400, "Escolha outra campanha como origem.", "SAME_CAMPAIGN")
    requireWritable(await loadMaster(target.campaignId, userId))
}

/** Repetir o pedido com a mesma `operation` devolve a mesma cópia. */
export async function startCopy(userId: string, operation: string, request: CopyRequest): Promise<CopyDoc> {
    const run = () => askCopy(userId, operation, request)
    const { kind } = request.target
    // Trazer trechos para uma campanha que já existe não é guardar nem começar: só a cópia dela é medida.
    const { copy } = kind === "existing" ? await run() : await measurePreparation(kind === "adventure" ? "adventure.save" : "adventure.start", run, { skip: ({ repeated }) => repeated })
    return copy
}

async function askCopy(userId: string, operation: string, request: CopyRequest): Promise<{ copy: CopyDoc; repeated: boolean }> {
    await authorizeCopy(request, userId)
    const known = await copies().findOne({ ownerId: userId, operation })
    if (known) return { copy: known, repeated: true }
    if (request.version === "original") {
        const missing = originalMissing({ original: await CampaignPlanVersions.findOne({ campaignId: request.sourceId, kind: "original" }).lean() })
        if (missing) throw new DomainError(409, missing, "NO_ORIGINAL")
    }
    if ((await copies().countDocuments({ ownerId: userId, state: "running" })) >= L.running) throw new DomainError(409, "Espere uma das cópias em andamento terminar.", "COPY_LIMIT")
    const now = Date.now()
    const copy: CopyDoc = {
        _id: randomUUID(),
        instance: instance(),
        ownerId: userId,
        operation,
        sourceId: request.sourceId,
        targetId: request.target.kind === "existing" ? request.target.campaignId : new Types.ObjectId().toHexString(),
        request,
        state: "running",
        stage: "read",
        progress: { done: 0, total: 0 },
        counts: {},
        bytes: 0,
        revision: 0,
        attempts: 0,
        next: now,
        createdAt: now,
        updatedAt: now,
    }
    try {
        await copies().insertOne(copy)
    } catch (error) {
        const twin = (error as { code?: unknown })?.code === 11000 ? await copies().findOne({ ownerId: userId, operation }) : null
        if (twin) return { copy: twin, repeated: true }
        throw error
    }
    countRequest("adventure.run")
    await auditCopy(userId, copy._id, "CRIAR", { sourceId: copy.sourceId, targetId: copy.targetId, target: request.target.kind, version: request.version, ...(request.replay ? { replay: true, reviewed: request.review?.length ?? 0 } : {}) })
    wakeCopies()
    await notifyCopy(copy._id, userId)
    return { copy, repeated: false }
}

/**
 * Para uma cópia em andamento ou dispensa uma que falhou. O que ela já tinha feito é apagado em seguida; nada tinha aparecido no destino.
 * A posse continua com quem está copiando: a limpeza só começa quando ele a solta, com os arquivos em trânsito já gravados.
 */
export async function cancelCopy(userId: string, copyId: string) {
    const now = Date.now()
    const saved = await copies().findOneAndUpdate({ _id: copyId, ownerId: userId, state: { $in: ["running", "failed"] } }, { $set: { state: "canceled", dirty: true, attempts: 0, next: now, updatedAt: now, finishedAt: now }, $inc: { revision: 1 } }, { returnDocument: "before" })
    if (!saved) {
        const copy = await copies().findOne({ _id: copyId, ownerId: userId })
        if (!copy) throw copyMissing()
        if (copy.state === "ready") throw new DomainError(409, "A cópia já terminou.", "COPY_FINISHED")
        return
    }
    // A que falhou já teve o desfecho dela: aqui só é dispensada.
    if (saved.state === "running") runsCancelled("adventure.run")
    await auditCopy(userId, copyId, "ATUALIZAR", { state: "canceled", stage: saved.stage })
    wakeCopies()
    await notifyCopy(copyId, userId)
}

/**
 * Retoma da etapa em que parou, aproveitando o que já foi copiado. `accepted`: segue sem estes arquivos, e só sem eles. `review`: decisões
 * sobre os textos que a pararam, somadas às que ela já tinha.
 */
export async function retryCopy(userId: string, copyId: string, { accepted = [], review = [] }: Partial<CopyRetry> = {}) {
    const copy = await copies().findOne({ _id: copyId, ownerId: userId })
    if (!copy) throw copyMissing()
    if (copy.state === "running") return
    if (copy.state !== "failed") throw new DomainError(409, "Esta cópia não pode ser retomada.", "COPY_FINISHED")
    await authorizeCopy(copy.request, userId)
    const now = Date.now()
    // Com espaço, limite, texto por conferir ou arquivo faltando, a origem ou o destino mudou: separa de novo.
    const again = copy.failure === "storage" || copy.failure === "internal" ? {} : { stage: "read" as const }
    const without = byAcceptance((copy.failure === "missing" && copy.missing) || [], accepted).known
    const decisions = copy.request.replay && review.length ? [...new Map([...(copy.request.review ?? []), ...review].map((row) => [row.key, row])).values()] : null
    const saved = await copies().updateOne({ _id: copyId, revision: copy.revision, state: "failed", $or: [{ until: { $exists: false } }, { until: { $lte: now } }] }, { $set: { state: "running", dirty: false, attempts: 0, next: now, updatedAt: now, ...again, ...(without.length ? { absent: [...(copy.absent ?? []), ...without] } : {}), ...(decisions ? { "request.review": decisions } : {}) }, $unset: { failure: 1, detail: 1, missing: 1, claim: 1, until: 1, metered: 1 }, $inc: { revision: 1 } })
    if (!saved.matchedCount) throw new DomainError(409, "A cópia está sendo limpa. Tente de novo em instantes.", "COPY_BUSY")
    countResume("adventure.run", "master")
    await auditCopy(userId, copyId, "ATUALIZAR", { state: "running", ...(without.length ? { without: without.length } : {}), ...(decisions ? { reviewed: review.length } : {}) })
    wakeCopies()
    await notifyCopy(copyId, userId)
}

export async function saveExpectedParty(master: Master, party: ExpectedParty | null) {
    requireWritable(master)
    await CampaignModel.updateOne({ _id: master.campaignId, ownerId: master.userId, status: "active" }, party ? { $set: { expectedParty: party } } : { $unset: { expectedParty: 1 } }, { timestamps: false })
    const { notifyEncounters } = await import("../encounters/realtime")
    await notifyEncounters(master.campaignId, master.userId)
}

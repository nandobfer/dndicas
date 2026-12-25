import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ACTIVE_VERSIONS, type ConflictDecision } from "../../materials/constants"
import type { MaterialPatch } from "../../materials/schema"
import { conflicts, marks, materials, parts, versions, type MaterialDoc, type VersionDoc } from "../../models/materials"
import { countResume, runsCancelled } from "../preparation-telemetry"
import { materialMissing, stale, type Master } from "./access"
import { auditMaterial, notifyMaterials } from "./realtime"
import { wakeMaterials } from "./wake"

/** Mudanças do mestre. A revisão que ele viu vai no filtro da gravação: outra janela que gravou antes recebe 409. */
const busy = () => new DomainError(409, "Espere a leitura terminar e tente de novo.", "MATERIAL_BUSY")
const done = async (master: Master) => notifyMaterials(master.campaignId, master.userId)

async function owned(master: Master, id: string, revision: number, session?: ClientSession): Promise<MaterialDoc> {
    const material = await materials().findOne({ _id: id, campaignId: master.campaignId, movedTo: { $exists: false } }, { session })
    if (!material) throw materialMissing()
    if (material.revision !== revision) throw stale()
    return material
}
/** Avança a revisão dentro da transação; quem chegou depois não encontra mais a dele. */
async function advance(id: string, revision: number, update: { $set?: Partial<MaterialDoc>; $unset?: Record<string, 1>; $addToSet?: Record<string, unknown> }, session: ClientSession) {
    const saved = await materials().updateOne({ _id: id, revision }, { ...update, $set: { ...update.$set, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    if (!saved.matchedCount) throw stale()
}
const transaction = <T>(run: (session: ClientSession) => Promise<T>) => mongoose.connection.transaction(run)

export async function patchMaterial(master: Master, id: string, revision: number, patch: MaterialPatch) {
    await transaction(async (session) => {
        const material = await owned(master, id, revision, session)
        if (patch.current !== undefined) {
            const version = await versions().findOne({ material: id, version: patch.current, state: { $nin: ["uploading", "removing"] } }, { session })
            if (!version) throw materialMissing()
            if (!version.counts.done) throw new DomainError(409, "Esta versão ainda não tem conteúdo lido.")
        }
        const { dismissSimilar, category, priority, ...rest } = patch
        await advance(
            id,
            revision,
            {
                $set: { ...rest, ...(category ? { category, categoryBy: "master" as const } : {}), ...(priority ? { priority, priorityBy: "master" as const } : {}) },
                ...(dismissSimilar && material.similar ? { $unset: { similar: 1 as const }, $addToSet: { dismissed: material.similar } } : {}),
            },
            session,
        )
    })
    await auditMaterial(master.userId, id, "ATUALIZAR", { campaignId: master.campaignId, fields: Object.keys(patch) })
    await done(master)
}

/** A versão sai de cena já; o arquivo é apagado pela limpeza, depois que o endereço de envio vence. Devolve quantas ainda não tinham terminado. */
async function dropVersions(list: Pick<VersionDoc, "_id" | "state">[], session: ClientSession): Promise<number> {
    const ids = list.map((v) => v._id)
    await versions().updateMany({ _id: { $in: ids } }, { $set: { state: "removing", next: 0, updatedAt: Date.now() }, $unset: { hash: 1, source: 1, claim: 1, until: 1, url: 1, sketch: 1, outline: 1 } }, { session })
    await parts().deleteMany({ version: { $in: ids } }, { session })
    await marks().deleteMany({ version: { $in: ids } }, { session })
    await conflicts().deleteMany({ $or: [{ "a.version": { $in: ids } }, { "b.version": { $in: ids } }] }, { session })
    return list.filter(({ state }) => state === "waiting" || ACTIVE_VERSIONS.includes(state)).length
}

export async function deleteMaterial(master: Master, id: string, revision: number) {
    const open = await transaction(async (session) => {
        await owned(master, id, revision, session)
        const dropped = await dropVersions(await versions().find({ material: id }, { session, projection: { _id: 1, state: 1 } }).toArray(), session)
        const removed = await materials().deleteOne({ _id: id, revision }, { session })
        if (!removed.deletedCount) throw stale()
        await materials().deleteMany({ campaignId: master.campaignId, "movedTo.materialId": id }, { session })
        await materials().updateMany({ campaignId: master.campaignId, similar: id }, { $unset: { similar: 1 } }, { session })
        return dropped
    })
    runsCancelled("material.import", open)
    await auditMaterial(master.userId, id, "EXCLUIR", { campaignId: master.campaignId })
    await done(master)
    wakeMaterials()
}

export async function deleteVersion(master: Master, id: string, number: number, revision: number) {
    const open = await transaction(async (session) => {
        const material = await owned(master, id, revision, session)
        const list = await versions().find({ material: id, state: { $nin: ["uploading", "removing"] } }, { session }).sort({ version: -1 }).toArray()
        const version = list.find((v) => v.version === number)
        if (!version) throw materialMissing()
        if (list.length === 1) throw new DomainError(409, "Esta é a única versão. Exclua o material inteiro.")
        const others = list.filter((v) => v !== version)
        const current = material.current === number ? (others.find((v) => v.counts.done) ?? others[0]!).version! : material.current
        const dropped = await dropVersions([version], session)
        await advance(id, revision, { $set: { current } }, session)
        return dropped
    })
    runsCancelled("material.import", open)
    await auditMaterial(master.userId, id, "EXCLUIR", { campaignId: master.campaignId, version: number })
    await done(master)
}

/** "É outra versão de…": o material vira a versão mais nova do outro, e a referência antiga segue abrindo. */
export async function joinMaterial(master: Master, id: string, revision: number, target: string) {
    if (id === target) throw new DomainError(400, "Escolha outro material.")
    await transaction(async (session) => {
        const material = await owned(master, id, revision, session)
        const into = await materials().findOne({ _id: target, campaignId: master.campaignId, movedTo: { $exists: false } }, { session })
        if (!into) throw materialMissing()
        const list = await versions().find({ material: id, state: { $ne: "removing" } }, { session }).toArray()
        if (list.length !== 1 || material.latest !== 1) throw new DomainError(409, "Só um material com uma única versão pode ser juntado a outro.")
        const [version] = list as [VersionDoc]
        if (ACTIVE_VERSIONS.includes(version.state)) throw busy()
        const number = into.latest + 1
        await versions().updateOne({ _id: version._id }, { $set: { material: target, version: number, promoted: true } }, { session })
        await advance(target, into.revision, { $set: { latest: number, ...(version.counts.done ? { current: number } : {}) }, ...(into.similar === id ? { $unset: { similar: 1 as const } } : {}) }, session)
        await advance(id, revision, { $set: { movedTo: { materialId: target, version: number } }, $unset: { similar: 1 } }, session)
        for (const side of ["a", "b"] as const) await conflicts().updateMany({ campaignId: master.campaignId, [`${side}.version`]: version._id }, { $set: { [`${side}.material`]: target } }, { session })
        await materials().updateMany({ campaignId: master.campaignId, similar: id }, { $unset: { similar: 1 } }, { session })
    })
    await auditMaterial(master.userId, target, "ATUALIZAR", { campaignId: master.campaignId, action: "juntar", from: id })
    await done(master)
}

/** Ler com IA o que passou do limite automático (e comparar de novo, agora com o texto que faltava). Devolve quantos entraram na fila; o que já está lendo não conta. */
export async function readWaiting(master: Master, ids: string[]) {
    const result = await versions().updateMany({ _id: { $in: ids }, campaignId: master.campaignId, state: "waiting" }, { $set: { state: "queued", phase: "ai", ai: true, attempts: 0, next: 0, updatedAt: Date.now() }, $unset: { failure: 1, compared: 1 } })
    if (result.modifiedCount) {
        await auditMaterial(master.userId, master.campaignId, "ATUALIZAR", { action: "ler-com-ia", versions: result.modifiedCount })
        await done(master)
        wakeMaterials()
    }
    return { queued: result.modifiedCount }
}

/** Repete só o que falhou. Página concluída nunca é paga de novo. */
export async function retryVersion(master: Master, id: string, number: number) {
    const version = await versions().findOne({ material: id, version: number, campaignId: master.campaignId, state: { $nin: ["uploading", "removing"] } })
    if (!version) throw materialMissing()
    if (ACTIVE_VERSIONS.includes(version.state)) return
    await transaction(async (session) => {
        const now = Date.now()
        const failed = { version: version._id, state: "failed" as const }
        // Sem `need`, a falha foi da leitura local: a parte é lida de novo do arquivo.
        const local = await parts().deleteMany({ ...failed, need: { $exists: false } }, { session })
        const paid = await parts().updateMany({ ...failed, need: { $exists: true } }, { $set: { state: "pending", attempts: 0, next: 0, updatedAt: now }, $unset: { failure: 1 } }, { session })
        const saved = await parts().countDocuments({ version: version._id }, { session })
        const phase = version.kind === "archive" || version.url ? ("receive" as const) : local.deletedCount || !version.total || saved < version.total ? ("open" as const) : paid.modifiedCount || version.state === "waiting" ? ("ai" as const) : ("finish" as const)
        const updated = await versions().updateOne(
            { _id: version._id, state: version.state },
            { $set: { state: "queued", phase, attempts: 0, next: 0, updatedAt: now, ...(paid.modifiedCount ? { ai: true } : {}) }, $unset: { failure: 1, ...(version.compared === "failed" ? { compared: 1 as const } : {}) } },
            { session },
        )
        if (!updated.matchedCount) throw busy()
    })
    // À espera do mestre, a leitura ainda não tinha terminado: é o mesmo pedido.
    if (version.state !== "waiting") countResume("material.import", "master")
    await auditMaterial(master.userId, id, "ATUALIZAR", { campaignId: master.campaignId, action: "tentar-de-novo", version: number })
    await done(master)
    wakeMaterials()
}

export async function decideConflict(master: Master, id: string, revision: number, decision: ConflictDecision | null) {
    const saved = await conflicts().updateOne({ _id: id, campaignId: master.campaignId, revision }, { ...(decision ? { $set: { decision, updatedAt: Date.now() } } : { $set: { updatedAt: Date.now() }, $unset: { decision: 1 } }), $inc: { revision: 1 } })
    if (!saved.matchedCount) throw (await conflicts().findOne({ _id: id, campaignId: master.campaignId })) ? stale() : materialMissing()
    await auditMaterial(master.userId, master.campaignId, "ATUALIZAR", { action: "conflito", conflict: id, decision })
    await done(master)
}

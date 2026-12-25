import { createHash, randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { publicAddress } from "@/lib/net/safe-fetch"
import { copyFile, getUploadUrl, headFile, storageErrorInfo, uploadFile } from "@/lib/storage/s3"
import { suggestCategory } from "../../materials/compare"
import { MATERIAL_LIMITS as L, type MaterialKind } from "../../materials/constants"
import { detectFormat, incompatibleHint } from "../../materials/formats"
import type { LinkInput, ReserveInput, TextInput } from "../../materials/schema"
import type { UploadReservationDto, UploadResultDto } from "../../materials/types"
import { materials, versions, type MaterialDoc, type VersionDoc } from "../../models/materials"
import { countItems, countMaterial, countRequest, runEnded, runsCancelled } from "../preparation-telemetry"
import { materialMissing, type Master } from "./access"
import { inspectObject, materialKey, removeFiles, uploadKey } from "./files"
import { auditMaterial, notifyMaterials } from "./realtime"
import { wakeMaterials } from "./wake"

export const instance = () => deployment("livekit").instance
export const EMPTY_COUNTS = { total: 0, done: 0, unreadable: 0, failed: 0, waiting: 0, ai: 0 }
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`

export async function usedBytes(campaignId: string, session?: ClientSession) {
    const [row] = await versions()
        .aggregate<{ bytes: number }>([{ $match: { campaignId, state: { $ne: "removing" } } }, { $group: { _id: null, bytes: { $sum: "$size" } } }], { session })
        .toArray()
    return row?.bytes ?? 0
}
export async function requireRoom(campaignId: string, bytes: number) {
    if ((await usedBytes(campaignId)) + bytes > L.campaignBytes) throw new DomainError(409, "Os materiais desta campanha chegaram ao limite de 5 GB. Exclua versões antigas para abrir espaço.", "MATERIALS_FULL")
}

async function requireTarget(campaignId: string, replace: string | undefined) {
    if (!replace) {
        if ((await materials().countDocuments({ campaignId })) >= L.materials) throw new DomainError(409, `Cada campanha guarda até ${L.materials} materiais.`)
        return
    }
    const material = await materials().findOne({ _id: replace, campaignId, movedTo: { $exists: false } })
    if (!material) throw materialMissing()
    if (material.latest >= L.versions) throw new DomainError(409, `Cada material guarda até ${L.versions} versões.`)
}

type Draft = Pick<VersionDoc, "campaignId" | "createdBy" | "folder" | "batch" | "kind" | "mime" | "name" | "size" | "origin"> & Partial<VersionDoc>
export function draftVersion(input: Draft): VersionDoc {
    const _id = input._id ?? randomUUID()
    const now = Date.now()
    return { _id, instance: instance(), key: materialKey(input.campaignId, _id), state: "uploading", phase: "open", total: 0, counts: EMPTY_COUNTS, pending: { pages: 0, seconds: 0 }, skipped: [], attempts: 0, next: 0, createdAt: now, updatedAt: now, ...input }
}

class AlreadyConfirmed extends Error {}
export type Attached = { status: "queued"; material: MaterialDoc; version: number } | { status: "duplicate"; material: MaterialDoc; version: number }

/** Quem já guarda este conteúdo na campanha. */
export async function findDuplicate(campaignId: string, hash: string): Promise<Attached | null> {
    const version = await versions().findOne({ campaignId, hash })
    const material = version?.material ? await materials().findOne({ _id: version.material }) : null
    return material ? { status: "duplicate", material, version: version!.version! } : null
}

/** Conteúdo novo na biblioteca. O arquivo que troca a versão de um material o aproveita. */
export function countReceived({ kind, size }: Pick<VersionDoc, "kind" | "size">, version: number) {
    countMaterial(kind, size)
    countItems("materials", version > 1 ? "reused" : "created", 1)
}

/**
 * Liga a versão recebida a um material (novo ou existente) e a põe na fila, tudo na mesma transação. O índice único do hash
 * decide os envios simultâneos do mesmo arquivo: só um entra.
 */
export async function attachVersion(version: VersionDoc, title: string): Promise<Attached> {
    const now = Date.now()
    try {
        const attached = await mongoose.connection.transaction(async (session) => {
            let material: MaterialDoc | null
            if (version.replace) {
                material = await materials().findOneAndUpdate(
                    { _id: version.replace, campaignId: version.campaignId, movedTo: { $exists: false } },
                    { $inc: { latest: 1 }, $set: { updatedAt: now } },
                    { session, returnDocument: "after" },
                )
                if (!material) throw materialMissing()
            } else {
                material = {
                    _id: randomUUID(),
                    campaignId: version.campaignId,
                    createdBy: version.createdBy,
                    title: title.slice(0, L.title) || "Sem título",
                    folder: version.folder,
                    category: suggestCategory(version.kind, `${version.folder} ${version.name}`),
                    categoryBy: "suggested",
                    // O que o próprio mestre escreveu vale mais que o livro.
                    priority: version.origin === "text" ? "high" : "normal",
                    priorityBy: "suggested",
                    current: 1,
                    latest: 1,
                    revision: 1,
                    createdAt: now,
                    updatedAt: now,
                }
                await materials().insertOne(material, { session })
            }
            const { _id, ...fields } = version
            const saved = await versions().updateOne({ _id, state: "uploading" }, { $set: { ...fields, material: material._id, version: material.latest, state: "queued", next: 0, updatedAt: now } }, { session })
            if (!saved.matchedCount) throw new AlreadyConfirmed()
            return { status: "queued" as const, material, version: material.latest }
        })
        // O tipo e o tamanho de um link só são conhecidos quando ele é buscado.
        if (version.origin !== "link") countReceived(version, attached.version)
        return attached
    } catch (error) {
        if (error instanceof AlreadyConfirmed) {
            const saved = await versions().findOne({ _id: version._id })
            const material = saved?.material ? await materials().findOne({ _id: saved.material }) : null
            if (material) return { status: "queued", material, version: saved!.version! }
            // Cancelado durante a conferência: a cópia feita aqui pode ter chegado depois da exclusão.
            if (!saved?.material) await removeFiles(version).catch(() => undefined)
            throw materialMissing()
        }
        if ((error as { code?: unknown }).code === 11000 && version.hash) {
            const duplicate = await findDuplicate(version.campaignId, version.hash)
            if (duplicate) return duplicate
        }
        throw error
    }
}

/**
 * Descarta uma reserva. O endereço de envio ainda vale por um tempo, então a limpeza final espera ele vencer. Se a confirmação
 * chegou antes, o arquivo já é do material: nada é apagado.
 */
export async function discardVersion(version: VersionDoc): Promise<boolean> {
    const discarded = await versions().updateOne({ _id: version._id, state: "uploading" }, { $set: { state: "removing", next: version.createdAt + L.uploadSeconds * 1000, updatedAt: Date.now() }, $unset: { hash: 1, source: 1 } })
    if (discarded.matchedCount) await removeFiles(version).catch(() => undefined)
    return discarded.matchedCount > 0
}
/** O pedido acabou antes de haver o que ler. Só conta quem encerrou a reserva: a confirmação repetida e a já cancelada não contam de novo. */
async function refuseVersion(version: VersionDoc, code: string) {
    if (!(await discardVersion(version))) return false
    runEnded("material.import", {}, "error", code)
    return true
}
/** Duas confirmações do mesmo envio repetido são uma repetição só. */
async function discardDuplicate(version: VersionDoc) {
    if (await refuseVersion(version, "duplicate")) countItems("materials", "deduplicated", 1)
}
/** Sem a versão ligada a um material, o que o mestre mandou não tem como continuar. */
const attachNew = (version: VersionDoc, title: string) =>
    attachVersion(version, title).catch(async (error: unknown) => {
        await refuseVersion(version, error instanceof DomainError ? "missing" : "internal").catch(() => undefined)
        throw error
    })

export async function reserveUpload(master: Master, input: ReserveInput): Promise<UploadReservationDto> {
    const hint = incompatibleHint(input.name)
    if (hint) throw new DomainError(415, hint, "MATERIAL_UNSUPPORTED")
    if (input.size > L.fileBytes) throw new DomainError(413, `O arquivo passa de ${megabytes(L.fileBytes)}.`)
    await requireTarget(master.campaignId, input.replace)
    await requireRoom(master.campaignId, input.size)
    if ((await versions().countDocuments({ campaignId: master.campaignId, batch: input.batch })) >= L.batchFiles) throw new DomainError(409, `Envie até ${L.batchFiles} arquivos por vez.`)
    const mime = "application/octet-stream"
    const version = draftVersion({ campaignId: master.campaignId, createdBy: master.userId, folder: input.folder, batch: input.batch, kind: "text", mime, name: input.name, size: input.size, origin: "upload", ...(input.replace ? { replace: input.replace } : {}) })
    const url = await getUploadUrl(uploadKey(master.campaignId, version._id), mime, L.uploadSeconds)
    await versions().insertOne(version)
    // Cada arquivo do lote reserva o próprio envio: o servidor não sabe quantos virão.
    countRequest("material.import", 1)
    return { id: version._id, url, headers: { "Content-Type": mime } }
}

/** Confere o arquivo que chegou ao storage (tamanho, tipo real e duplicata) e o põe na fila. Repetir é seguro. */
export async function completeUpload(master: Master, id: string): Promise<UploadResultDto> {
    const version = await versions().findOne({ _id: id, campaignId: master.campaignId, createdBy: master.userId, state: { $ne: "removing" } })
    if (!version) throw materialMissing()
    if (version.state !== "uploading") return result(await attachVersion(version, version.name))
    const source = uploadKey(version.campaignId, id)
    const refuse = async (status: number, message: string, code: string, reason: string) => {
        await refuseVersion(version, reason)
        return new DomainError(status, message, code)
    }
    let found: Awaited<ReturnType<typeof inspectObject>>
    try {
        const { contentLength } = await headFile(source)
        if (!contentLength) throw await refuse(400, "O arquivo está vazio.", "MATERIAL_EMPTY", "empty")
        if (contentLength !== version.size) throw await refuse(400, "O arquivo chegou incompleto. Envie de novo.", "MATERIAL_INCOMPLETE", "incomplete")
        await copyFile(source, version.key)
        found = await inspectObject(version.key)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (storageErrorInfo(error).kind === "not_found") throw await refuse(400, "O arquivo não chegou. Envie de novo.", "MATERIAL_NOT_UPLOADED", "missing")
        throw new DomainError(502, "O armazenamento não respondeu. Tente confirmar de novo.", "MATERIAL_STORAGE")
    }
    const format = detectFormat(found.head, version.name)
    if (!format.ok) throw await refuse(415, format.hint, "MATERIAL_UNSUPPORTED", format.reason)
    if (format.kind === "archive" && version.replace) throw await refuse(415, "Para trocar a versão, envie o arquivo direto, sem compactar.", "MATERIAL_UNSUPPORTED", "unsupported")
    const attached = await attachVersion({ ...version, kind: format.kind, mime: format.mime, size: found.size, hash: found.hash, phase: format.kind === "archive" ? "receive" : "open" }, titleOf(version.name)).catch(async (error: unknown) => {
        // O material a trocar saiu: confirmar de novo não resolve. Uma falha do banco, sim, e a reserva espera.
        if (error instanceof DomainError) await refuseVersion(version, "missing")
        throw error
    })
    if (attached.status === "duplicate") await discardDuplicate(version)
    return finish(master, attached, format.kind, version.origin)
}

export async function cancelUpload(master: Master, id: string) {
    const version = await versions().findOne({ _id: id, campaignId: master.campaignId, createdBy: master.userId, state: "uploading" })
    if (version && (await discardVersion(version))) runsCancelled("material.import")
}

export async function addText(master: Master, input: TextInput): Promise<UploadResultDto> {
    const bytes = Buffer.from(input.text, "utf8")
    const hash = createHash("sha256").update(bytes).digest("hex")
    const known = await findDuplicate(master.campaignId, hash)
    if (known) {
        countRequest("material.import", 1)
        runEnded("material.import", {}, "error", "duplicate")
        countItems("materials", "deduplicated", 1)
        return result(known)
    }
    await requireTarget(master.campaignId, input.replace)
    await requireRoom(master.campaignId, bytes.length)
    const version = draftVersion({ campaignId: master.campaignId, createdBy: master.userId, folder: input.folder, batch: input.batch, kind: "text", mime: "text/plain", name: `${input.title}.md`.slice(-L.name), size: bytes.length, hash, origin: "text", ...(input.replace ? { replace: input.replace } : {}) })
    // O hash só entra na confirmação: até lá, outra gravação igual pode vencer.
    const { hash: _hash, ...reserved } = version
    await versions().insertOne(reserved)
    countRequest("material.import", 1)
    try {
        await uploadFile(version.key, bytes, "text/plain; charset=utf-8")
    } catch {
        await refuseVersion(version, "storage")
        throw new DomainError(502, "O armazenamento não respondeu. Tente de novo.", "MATERIAL_STORAGE")
    }
    const attached = await attachNew(version, input.title)
    if (attached.status === "duplicate") await discardDuplicate(version)
    return finish(master, attached, "text", "text")
}

export async function addLink(master: Master, input: LinkInput): Promise<UploadResultDto> {
    await requireTarget(master.campaignId, input.replace)
    await requireRoom(master.campaignId, 0)
    const address = publicAddress(input.url)
    const version = draftVersion({ campaignId: master.campaignId, createdBy: master.userId, folder: input.folder, batch: input.batch, kind: "web", mime: "text/html", name: linkName(address), size: 0, origin: "link", phase: "receive", url: input.url, address, ...(input.replace ? { replace: input.replace } : {}) })
    await versions().insertOne(version)
    countRequest("material.import", 1)
    return finish(master, await attachNew(version, linkName(address)), "web", "link")
}

export const linkName = (address: string) => {
    const { hostname, pathname } = new URL(address)
    let last = pathname.split("/").filter(Boolean).at(-1) ?? ""
    try {
        last = decodeURIComponent(last)
    } catch {
        // Endereço com porcentagem solta: fica como veio.
    }
    return (last ? `${hostname} — ${last}` : hostname).slice(0, L.name)
}
export const titleOf = (name: string) => name.replace(/\.[a-z0-9]{1,8}$/i, "").replace(/_+/g, " ").trim()

const result = ({ status, material, version }: Attached): UploadResultDto => ({ status, material: { id: material._id, title: material.title, version } })
async function finish(master: Master, attached: Attached, kind: MaterialKind, origin: VersionDoc["origin"]) {
    if (attached.status === "queued") {
        await auditMaterial(master.userId, attached.material._id, attached.version > 1 ? "ATUALIZAR" : "CRIAR", { campaignId: master.campaignId, action: attached.version > 1 ? "nova-versao" : "adicionar", kind, origin, version: attached.version })
        await notifyMaterials(master.campaignId, master.userId)
        wakeMaterials()
    }
    return result(attached)
}

/** Reservas abandonadas e versões excluídas: o registro só some depois do arquivo. */
export async function cleanMaterials(now = Date.now()) {
    await versions().updateMany({ instance: instance(), state: "uploading", createdAt: { $lt: now - L.abandonedMs } }, { $set: { state: "removing", next: 0, updatedAt: now }, $unset: { hash: 1, source: 1 } })
    let removed = 0
    for (const version of await versions().find({ instance: instance(), state: "removing", next: { $lte: now } }).limit(100).toArray()) {
        try {
            await removeFiles(version)
        } catch {
            logger.warn({ version: version._id }, "Arquivo de material aguardando exclusão no storage.")
            continue
        }
        await versions().deleteOne({ _id: version._id, state: "removing" })
        removed++
    }
    return removed
}

import { rm } from "node:fs/promises"
import { Readable } from "node:stream"
import type { Entry, ZipFile } from "yauzl"
import { SafeFetchError, safeFetch } from "@/lib/net/safe-fetch"
import { uploadFile, uploadPath } from "@/lib/storage/s3"
import { MATERIAL_LIMITS as L, type ArchiveRefusal, type MaterialFailure } from "../../materials/constants"
import { detectFormat, incompatibleHint } from "../../materials/formats"
import type { VersionDto } from "../../materials/types"
import { versions, type VersionDoc } from "../../models/materials"
import { downloadVersion, fingerprint } from "./files"
import { alive, commit, sha256, type Job } from "./job"
import { entriesOf, entryPath, isLink, openZip, streamOf } from "./readers/zip"
import { ReaderError } from "./readers/types"
import { countItems, countRequest, materialEnded } from "../preparation-telemetry"
import { notifyMaterials } from "./realtime"
import { attachVersion, countReceived, discardVersion, draftVersion, findDuplicate, titleOf, usedBytes } from "./uploads"

const LINK_FAILURES: Record<SafeFetchError["code"], MaterialFailure> = { invalid: "link-blocked", blocked: "link-blocked", redirect: "link-unavailable", "too-large": "too-large", timeout: "link-unavailable", status: "link-unavailable", network: "link-unavailable" }

/** Busca o link uma vez e guarda a cópia: a página externa nunca é aberta ao vivo. */
export async function receiveLink(job: Job) {
    const { version } = job
    if (!version.url) throw new ReaderError("internal")
    let page: Awaited<ReturnType<typeof safeFetch>>
    try {
        page = await safeFetch(version.url, { maxBytes: L.linkBytes, timeoutMs: L.linkTimeoutMs, redirects: 3, signal: job.signal })
    } catch (error) {
        alive(job)
        throw new ReaderError(error instanceof SafeFetchError ? LINK_FAILURES[error.code] : "link-unavailable")
    }
    alive(job)
    const last = new URL(page.address).pathname.split("/").at(-1) ?? ""
    const name = page.contentType === "text/html" || page.contentType === "application/xhtml+xml" ? "pagina.html" : page.contentType === "text/plain" ? "texto.txt" : last
    const format = detectFormat(page.bytes.subarray(0, 8192), name)
    if (!format.ok) throw new ReaderError(format.reason)
    if (format.kind === "archive" && version.version! > 1) throw new ReaderError("unsupported")
    if ((await usedBytes(version.campaignId)) + page.bytes.length > L.campaignBytes) throw new ReaderError("too-large")
    const hash = sha256(page.bytes)
    if (await findDuplicate(version.campaignId, hash)) throw new ReaderError("duplicate")
    try {
        await uploadFile(version.key, page.bytes, format.mime)
    } catch {
        throw new ReaderError("storage")
    }
    try {
        await commit(job, { kind: format.kind, mime: format.mime, name: format.kind === "web" ? version.name : last || version.name, size: page.bytes.length, hash, address: page.address, phase: format.kind === "archive" ? "receive" : "open", attempts: 0 }, undefined, ["url"])
    } catch (error) {
        if ((error as { code?: unknown }).code === 11000) throw new ReaderError("duplicate")
        throw error
    }
    countReceived({ kind: format.kind, size: page.bytes.length }, version.version!)
}

/** Entradas que os sistemas criam sozinhos: somem sem aviso. */
const NOISE = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._)/i

/**
 * Abre o ZIP em fluxo, uma entrada por vez, contando os bytes de verdade (o tamanho declarado não vale). Cada arquivo aceito
 * vira um material próprio; o recusado aparece com o motivo e não derruba os demais. Repetir a passada não duplica nada.
 */
export async function receiveArchive(job: Job) {
    const { version } = job
    const file = await downloadVersion(version, job.dir, job.signal)
    const zip = await openZip(file, true)
    const skipped: VersionDto["skipped"] = []
    let added = 0
    let total = 0
    let index = 0
    let halted = false
    try {
        for await (const entry of entriesOf(zip, L.batchFiles * 4)) {
            alive(job)
            index++
            const path = entryPath(entry)
            const refuse = (reason: ArchiveRefusal) => skipped.push({ path: (path ?? "Entrada sem nome válido").slice(0, L.folder), reason })
            if (path === null) {
                refuse("path")
                continue
            }
            if (path.endsWith("/") || NOISE.test(path)) continue
            if (halted) refuse("unread")
            else if (isLink(entry)) refuse("link")
            else if (entry.isEncrypted()) refuse("password")
            else if (added >= L.batchFiles) refuse("full")
            else {
                const budget = Math.min(L.archiveBytes, Math.max(version.size * L.archiveRatio, 1024 * 1024)) - total
                const result = await receiveEntry(job, zip, entry, path, `${version._id}:${index}`, budget)
                total += result.bytes
                if (result.refused) refuse(result.refused)
                else added++
                // Expansão suspeita: o resto do arquivo não é aberto, só listado para o mestre saber o que faltou.
                halted = result.refused === "ratio"
            }
        }
    } finally {
        zip.close()
    }
    const skippedCounts: NonNullable<VersionDoc["skippedCounts"]> = {}
    for (const { reason } of skipped) skippedCounts[reason] = (skippedCounts[reason] ?? 0) + 1
    const { metered } = job.version
    await commit(job, { state: "ready", skippedCounts, total: added, counts: { total: added, done: added, unreadable: 0, failed: 0, waiting: 0, ai: 0 }, skipped: skipped.slice(0, 500), readAt: Date.now() }, undefined, ["metered", "failure"])
    materialEnded(job.version.kind, { metered }, "ok")
    countItems("materials", "deduplicated", skippedCounts.duplicate ?? 0)
}

async function receiveEntry(job: Job, zip: ZipFile, entry: Entry, path: string, source: string, budget: number): Promise<{ bytes: number; refused?: ArchiveRefusal }> {
    const { version } = job
    const before = await versions().findOne({ source })
    if (before && before.state !== "uploading") return { bytes: before.size }
    // Sobra de uma passada interrompida antes da confirmação.
    if (before) await discardVersion(before)
    const parts = path.split("/")
    const name = parts.pop()!.slice(-L.name)
    if (/\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/i.test(name)) return { bytes: 0, refused: "nested" }
    if (incompatibleHint(name)) return { bytes: 0, refused: "unsupported" }
    if (!entry.uncompressedSize) return { bytes: 0, refused: "empty" }
    if (entry.uncompressedSize > L.fileBytes) return { bytes: 0, refused: "too-large" }
    const ratio = Math.max(entry.compressedSize, 1) * L.archiveRatio
    const out = `${job.dir}/entry`
    const cap = Math.max(0, Math.min(L.fileBytes, budget, Math.max(ratio, 1024 * 1024)))
    let found: Awaited<ReturnType<typeof fingerprint>>
    try {
        found = await fingerprint(Readable.from(await streamOf(zip, entry)), cap, out)
    } catch (error) {
        await rm(out, { force: true })
        alive(job)
        if (!(error instanceof ReaderError) || error.code !== "too-large") return { bytes: 0, refused: "corrupted" }
        return { bytes: cap, refused: cap === L.fileBytes ? "too-large" : "ratio" }
    }
    try {
        const bytes = found.size
        if (!bytes) return { bytes, refused: "empty" }
        if (bytes !== entry.uncompressedSize) return { bytes, refused: "corrupted" }
        const format = detectFormat(found.head, name)
        if (!format.ok) return { bytes, refused: format.reason }
        if (format.kind === "archive") return { bytes, refused: "nested" }
        if (await findDuplicate(version.campaignId, found.hash)) return { bytes, refused: "duplicate" }
        if ((await usedBytes(version.campaignId)) + bytes > L.campaignBytes) return { bytes, refused: "full" }
        const folder = [version.folder, titleOf(version.name), ...parts].filter(Boolean).join("/").slice(0, L.folder)
        const child = draftVersion({ campaignId: version.campaignId, createdBy: version.createdBy, folder, batch: version.batch, kind: format.kind, mime: format.mime, name, size: bytes, hash: found.hash, origin: "archive", source })
        const { hash: _hash, ...reserved } = child
        await versions().insertOne(reserved)
        try {
            await uploadPath(child.key, out, bytes, format.mime)
        } catch {
            await discardVersion(child)
            throw new ReaderError("storage")
        }
        alive(job)
        const attached = await attachVersion(child, titleOf(name))
        if (attached.status === "duplicate") {
            await discardVersion(child)
            return { bytes, refused: "duplicate" }
        }
        countRequest("material.import", 1, "batch")
        await notifyMaterials(version.campaignId, version.createdBy)
        return { bytes }
    } finally {
        await rm(out, { force: true })
    }
}

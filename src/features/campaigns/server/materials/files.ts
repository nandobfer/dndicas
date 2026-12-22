import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdtemp, open, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import { DomainError } from "@/lib/api/route"
import { deleteFile, getFileObject, storageErrorInfo } from "@/lib/storage/s3"
import { MATERIAL_LIMITS } from "../../materials/constants"
import type { VersionDoc } from "../../models/materials"
import { materialMissing } from "./access"
import { ReaderError } from "./readers/types"

const HEAD = 8192
export const materialKey = (campaignId: string, version: string) => `campaigns/${campaignId}/materials/${version}/original`
/** Onde o navegador grava. O endereço de envio nunca aponta para o arquivo que os leitores usam. */
export const uploadKey = (campaignId: string, version: string) => `campaigns/${campaignId}/materials/${version}/upload`

export async function workspace() {
    const dir = await mkdtemp(tmpdir() + "/material-")
    return { dir, dispose: () => rm(dir, { recursive: true, force: true }) }
}

export interface Fingerprint {
    hash: string
    size: number
    head: Uint8Array
}

/** Hash, tamanho e primeiros bytes de um fluxo, gravando-o no disco quando há destino. */
export async function fingerprint(source: Readable, max: number, file?: string): Promise<Fingerprint> {
    const hash = createHash("sha256")
    const head: Buffer[] = []
    let size = 0
    let kept = 0
    const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
            size += chunk.length
            if (size > max) return done(new ReaderError("too-large"))
            hash.update(chunk)
            if (kept < HEAD) {
                head.push(chunk.subarray(0, HEAD - kept))
                kept += head.at(-1)!.length
            }
            done(null, chunk)
        },
    })
    if (file) await pipeline(source, meter, createWriteStream(file, { mode: 0o600 }))
    else await pipeline(source, meter, async (stream) => { for await (const chunk of stream) void chunk })
    return { hash: hash.digest("hex"), size, head: new Uint8Array(Buffer.concat(head)) }
}

async function objectOf(key: string, signal?: AbortSignal) {
    const { body } = await getFileObject(key, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(300000)]) : AbortSignal.timeout(300000) })
    if (!body) throw new ReaderError("storage")
    return Readable.fromWeb(body as unknown as WebStream<Uint8Array>)
}
export const inspectObject = async (key: string) => fingerprint(await objectOf(key), MATERIAL_LIMITS.fileBytes)

/** Baixa o arquivo da versão para o disco, conferindo se é o mesmo que foi confirmado. */
export async function downloadVersion(version: Pick<VersionDoc, "key" | "hash">, dir: string, signal?: AbortSignal) {
    const file = `${dir}/original`
    let found: Fingerprint
    try {
        found = await fingerprint(await objectOf(version.key, signal), MATERIAL_LIMITS.fileBytes, file)
    } catch {
        throw new ReaderError("storage")
    }
    if (found.hash !== version.hash) throw new ReaderError("storage")
    return file
}

export async function headOf(file: string) {
    const handle = await open(file)
    try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD), 0, HEAD, 0)
        return new Uint8Array(buffer.subarray(0, bytesRead))
    } finally {
        await handle.close()
    }
}

export async function removeFiles(version: Pick<VersionDoc, "_id" | "campaignId">) {
    await deleteFile(uploadKey(version.campaignId, version._id))
    await deleteFile(materialKey(version.campaignId, version._id))
}

const INLINE = /^(application\/pdf|image\/(png|jpeg|webp|gif)|audio\/)/

/** Arquivo original pela rota autenticada, com `Range`. O navegador nunca recebe a chave nem o endereço do storage. */
export async function serveFile(version: VersionDoc, req: Request, recheck: () => Promise<unknown>) {
    const range = req.headers.get("range")
    if (range && !/^bytes=(\d+-\d*|-\d+)$/.test(range)) throw new DomainError(416, "Trecho inválido.")
    let file: Awaited<ReturnType<typeof getFileObject>>
    try {
        file = await getFileObject(version.key, range ? { range } : {})
    } catch (error) {
        if (storageErrorInfo(error).kind === "not_found") throw materialMissing()
        throw new DomainError(502, "Não foi possível carregar o arquivo. Tente de novo.")
    }
    try {
        await recheck()
    } catch (error) {
        await file.body?.cancel().catch(() => undefined)
        throw error
    }
    const inline = INLINE.test(version.mime) && !new URL(req.url).searchParams.has("download")
    return new Response(file.body, {
        status: file.contentRange ? 206 : 200,
        headers: {
            "Content-Type": inline ? version.mime : "application/octet-stream",
            "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(version.name)}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            ...(file.contentLength != null ? { "Content-Length": String(file.contentLength) } : {}),
            ...(file.contentRange ? { "Content-Range": file.contentRange } : {}),
        },
    })
}

import { execFile } from "node:child_process"
import { createWriteStream } from "node:fs"
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import { promisify } from "node:util"
import sharp from "sharp"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { deleteFile, getFileObject, getUploadUrl, headFile, storageErrorInfo, uploadFile, uploadPath } from "@/lib/storage/s3"
import { MapAssets } from "../models/maps"
import { VIDEO_HINT, VIDEO_LIMITS as L, videoReservation, type VideoReservation, type VideoType } from "../maps/schema"
import { discardAsset, sweepAssets, unavailable, UPLOAD_SECONDS } from "./map-assets"

/** Tempo máximo de um processamento: depois dele, outro pedido pode retomar o mesmo envio. */
const LEASE = 5 * 60_000
const formats: Record<VideoType, { demuxer: string; muxer: string; codec: RegExp; head: (bytes: Buffer) => boolean }> = {
    "video/mp4": { demuxer: "mov", muxer: "mp4", codec: /^h264$/, head: (b) => b.toString("latin1", 4, 8) === "ftyp" },
    "video/webm": {
        demuxer: "matroska",
        muxer: "webm",
        codec: /^vp[89]$/,
        head: (b) => b.readUInt32BE(0) === 0x1a45dfa3 && b.includes("webm"),
    },
}
const invalid = () => new DomainError(415, `Escolha um vídeo válido: ${VIDEO_HINT}`, "MAP_VIDEO_FORMAT")
const large = () => new DomainError(413, `O vídeo passa do limite: ${VIDEO_HINT}`, "MAP_VIDEO_LIMIT")
const gone = () => new DomainError(404, "O envio do vídeo expirou. Envie de novo.", "MAP_VIDEO_GONE")

async function run(command: "ffmpeg" | "ffprobe", args: string[]) {
    try {
        return (await promisify(execFile)(command, args, { timeout: 120_000, maxBuffer: 1024 * 1024, killSignal: "SIGKILL" })).stdout
    } catch (err) {
        if ((err as { code?: unknown }).code !== "ENOENT") throw invalid()
        logger.error({ module: "campaign-maps", command }, "ffmpeg ausente: mapas em vídeo indisponíveis")
        throw new DomainError(503, "A conferência de vídeo está indisponível. Tente mais tarde.", "MAP_VIDEO_TOOL")
    }
}
type Stream = { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; pix_fmt?: string }
async function probe(file: string, demuxer: string) {
    const entries = "stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt:format=duration"
    const args = ["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-show_entries", entries, "-of", "json", file]
    const { streams = [], format } = JSON.parse(await run("ffprobe", args)) as { streams?: Stream[]; format?: { duration?: string } }
    return { streams, durationMs: Math.round(Number(format?.duration) * 1000) }
}
/**
 * Confere o arquivo, tira o áudio sem recodificar e gera a imagem estática. O tipo informado pelo navegador só
 * escolhe o formato esperado: quem decide é o conteúdo.
 */
export async function prepareVideo(source: string, type: VideoType, posterMs: number) {
    const { demuxer, muxer, codec, head } = formats[type]
    const handle = await open(source)
    try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0)
        if (bytesRead < 12 || !head(buffer.subarray(0, bytesRead))) throw invalid()
    } finally {
        await handle.close()
    }
    const videos = (await probe(source, demuxer)).streams.filter((s) => s.codec_type === "video"),
        [video] = videos
    if (videos.length !== 1 || !codec.test(video.codec_name ?? "") || !/^yuvj?420p$/.test(video.pix_fmt ?? "")) throw invalid()
    const { width = 0, height = 0 } = video,
        [frames, seconds] = (video.avg_frame_rate ?? "").split("/").map(Number)
    if (!width || !height) throw invalid()
    if (width > L.side || height > L.side || frames / seconds > L.fps + 0.5) throw large()
    const dir = path.dirname(source),
        file = path.join(dir, "mapa"),
        still = path.join(dir, "quadro.png")
    const input = ["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-f", demuxer, "-i", source]
    const output = ["-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-c", "copy"]
    // O teto vale já na cópia: a duração declarada pelo arquivo pode ser falsa ou nem existir.
    const limit = ["-t", String(L.ms / 1000 + 1), ...(muxer === "mp4" ? ["-movflags", "+faststart"] : [])]
    await run("ffmpeg", [...input, ...output, ...limit, "-f", muxer, file])
    const { durationMs, streams } = await probe(file, demuxer)
    if (!(durationMs > 0) || streams.length !== 1) throw invalid()
    if (durationMs > L.ms) throw large()
    const frameAt = (ms: number) =>
        run("ffmpeg", [
            ...["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-ss", (ms / 1000).toFixed(3), "-f", demuxer, "-i", file],
            ...["-frames:v", "1", "-threads", "2", "-f", "image2", "-c:v", "png", still],
        ])
    await frameAt(Math.max(0, Math.min(posterMs, durationMs - 1)))
    // Um instante depois do último quadro não gera imagem: vale o primeiro.
    if (!(await stat(still).catch(() => null))) await frameAt(0)
    const image = await readFile(still).catch(() => {
        throw invalid()
    })
    const { data: poster, info } = await sharp(image).webp({ quality: 90 }).toBuffer({ resolveWithObject: true })
    const thumbnail = await sharp(image).resize(512, 384, { fit: "inside", withoutEnlargement: true }).webp().toBuffer()
    return { file, size: (await stat(file)).size, durationMs, poster, thumbnail, width: info.width, height: info.height }
}

/** Reserva o envio direto ao armazenamento: o arquivo não passa pelo limite de corpo das rotas. */
export async function reserveVideo(campaignId: string, createdBy: string, input: unknown): Promise<VideoReservation> {
    const { data } = videoReservation.safeParse(input)
    if (!data) throw large()
    await sweepAssets(campaignId)
    const _id = new Types.ObjectId(),
        prefix = `campaigns/${campaignId}/maps/${_id}`
    const video = { key: `${prefix}/video`, upload: `${prefix}/upload`, declared: data.size, type: data.type }
    await MapAssets.create({
        _id,
        campaignId,
        createdBy,
        operation: crypto.randomUUID(),
        state: "pending",
        storageKey: `${prefix}/original`,
        thumbnailKey: `${prefix}/thumbnail`,
        video,
    })
    return { id: String(_id), url: await getUploadUrl(video.upload, data.type, UPLOAD_SECONDS), headers: { "Content-Type": data.type } }
}

async function download(key: string, declared: number, file: string) {
    let body: ReadableStream<Uint8Array> | null
    try {
        if ((await headFile(key)).contentLength !== declared)
            throw new DomainError(400, "O vídeo chegou incompleto. Envie de novo.", "MAP_VIDEO_INCOMPLETE")
        body = (await getFileObject(key, { signal: AbortSignal.timeout(120_000) })).body
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (storageErrorInfo(error).kind === "not_found")
            throw new DomainError(400, "O vídeo não chegou. Envie de novo.", "MAP_VIDEO_INCOMPLETE")
        throw unavailable()
    }
    if (!body) throw unavailable()
    let size = 0
    const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
            size += chunk.length
            done(size > declared ? large() : null, chunk)
        },
    })
    try {
        await pipeline(Readable.fromWeb(body as unknown as WebStream<Uint8Array>), meter, createWriteStream(file, { mode: 0o600 }))
    } catch (error) {
        throw error instanceof DomainError ? error : unavailable()
    }
    if (size !== declared) throw unavailable()
}

/**
 * Trata um envio reservado e o deixa pronto para a transação que grava a versão do mapa. Arquivo inválido ou
 * incompleto é apagado; falha do armazenamento preserva o envio, e o mesmo pedido pode ser repetido.
 */
export async function stageVideo(campaignId: string, createdBy: string, id: string, posterMs: number) {
    const now = Date.now()
    const row = await MapAssets.findOneAndUpdate(
        {
            _id: id,
            campaignId,
            createdBy,
            state: "pending",
            video: { $exists: true },
            $or: [{ "video.until": { $exists: false } }, { "video.until": { $lt: now } }],
        },
        { $set: { "video.until": now + LEASE } },
        { returnDocument: "after" },
    )
    if (!row?.video) {
        if (await MapAssets.exists({ _id: id, campaignId, createdBy, state: "pending", video: { $exists: true } }))
            throw new DomainError(409, "Este vídeo ainda está sendo preparado. Aguarde e tente novamente.", "MAP_VIDEO_BUSY")
        throw gone()
    }
    const { video } = row,
        dir = await mkdtemp(path.join(tmpdir(), "map-video-"))
    try {
        const source = path.join(dir, "envio")
        await download(video.upload, video.declared, source)
        const { file, poster, thumbnail, ...info } = await prepareVideo(source, video.type, posterMs)
        try {
            await uploadPath(video.key, file, info.size, video.type)
            await uploadFile(row.storageKey, poster, "image/webp")
            await uploadFile(row.thumbnailKey, thumbnail, "image/webp")
        } catch {
            throw unavailable()
        }
        row.set({
            width: info.width,
            height: info.height,
            size: poster.length,
            mimeType: "image/webp",
            video: { ...video, size: info.size, durationMs: info.durationMs, until: Date.now() + LEASE },
        })
        const saved = await MapAssets.updateOne(
            { _id: id, state: "pending", "video.until": video.until },
            { $set: { width: row.width, height: row.height, size: row.size, mimeType: row.mimeType, video: row.video } },
        )
        if (!saved.matchedCount) throw gone()
        void deleteFile(video.upload).catch(() => undefined)
        return row
    } catch (error) {
        if (error instanceof DomainError && error.status < 500) await discardAsset(id)
        else await MapAssets.updateOne({ _id: id, "video.until": video.until }, { $unset: { "video.until": 1 } })
        throw error
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

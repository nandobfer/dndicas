import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { getFileObject, storageErrorInfo } from "@/lib/storage/s3"
import { readLimited } from "@/features/ai/server/image-references"
import { MAX_UPLOAD, kindLabels, libraryKey, libraryTrack, limits, type Kind } from "../../sound/schema"
import { SoundTracks } from "../../models/sound"
import { missing } from "../access"
import { audible } from "./state"

const formats = {
    mp3: { mime: "audio/mpeg", demuxer: "mp3", codec: /^mp3$/ },
    m4a: { mime: "audio/mp4", demuxer: "mov", codec: /^aac$/ },
    wav: { mime: "audio/wav", demuxer: "wav", codec: /^pcm_(?:u8|s16le|s24le|s32le|f32le)$/ },
}
const invalid = () => new DomainError(415, "Escolha um áudio válido em MP3, M4A (AAC) ou WAV.", "SOUND_FORMAT")

function sniff(bytes: Buffer): keyof typeof formats | undefined {
    if (bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2)) return "mp3"
    if (bytes.toString("latin1", 4, 8) === "ftyp") return "m4a"
    if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE") return "wav"
}
export function checkLimits(kind: Kind, size: number, durationMs: number) {
    const max = limits[kind]
    if (size > max.bytes || durationMs > max.ms) {
        const length = max.ms < 60_000 ? `${max.ms / 1000} segundos` : `${max.ms / 60_000} minutos`
        throw new DomainError(413, `${kindLabels[kind]}: o limite é ${max.bytes / 1024 / 1024} MB e ${length}.`, "SOUND_LIMIT")
    }
}
type Probe = { streams?: { codec_type?: string; codec_name?: string; disposition?: { attached_pic?: number } }[]; format?: { duration?: string } }
/** Confere assinatura, codec e duração. O tipo informado pelo navegador não é considerado. */
export async function readAudio(req: Request, kind: Kind) {
    const large = () => checkLimits(kind, Infinity, 0)
    if (Number(req.headers.get("content-length")) > MAX_UPLOAD) large()
    const data = req.body && (await readLimited(req.body, limits[kind].bytes))
    if (data === null && req.body) large()
    if (!data?.length) throw invalid()
    const bytes = Buffer.from(data),
        format = sniff(bytes)
    if (!format) throw invalid()
    const { mime, demuxer, codec } = formats[format]
    const dir = await mkdtemp(path.join(tmpdir(), "sound-")),
        file = path.join(dir, "audio")
    let probe: Probe
    try {
        await writeFile(file, bytes)
        const args = ["-v", "error", "-protocol_whitelist", "file", "-f", demuxer]
        const entries = "stream=codec_type,codec_name:stream_disposition=attached_pic:format=duration"
        const { stdout } = await promisify(execFile)("ffprobe", [...args, "-show_entries", entries, "-of", "json", file], {
            timeout: 30_000,
            maxBuffer: 65536,
            killSignal: "SIGKILL",
        })
        probe = JSON.parse(stdout) as Probe
    } catch (err) {
        if ((err as { code?: unknown }).code !== "ENOENT") throw invalid()
        logger.error({ err }, "ffprobe ausente: envio de áudio indisponível")
        throw new DomainError(503, "A conferência de áudio está indisponível. Tente mais tarde.")
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
    // A capa do álbum aparece como um vídeo anexado; qualquer outro fluxo é recusado.
    const audio = (probe.streams ?? []).filter((s) => !s.disposition?.attached_pic)
    const durationMs = Math.round(Number(probe.format?.duration) * 1000)
    if (audio.length !== 1 || audio[0]!.codec_type !== "audio" || !codec.test(audio[0]!.codec_name ?? "") || !(durationMs > 0)) throw invalid()
    checkLimits(kind, bytes.length, durationMs)
    return { bytes, mime, size: bytes.length, durationMs }
}

type Reader = { campaignId: string; owner: boolean }
/**
 * Arquivo de uma faixa. O acervo de fábrica é igual para todas as campanhas; o da campanha só sai para o mestre ou
 * para quem precisa dele agora. O acesso é conferido antes e depois de abrir o objeto.
 */
export async function soundFile(id: string, authorize: () => Promise<Reader>) {
    const factory = libraryTrack(id)
    const locate = async () => {
        const reader = await authorize()
        if (factory) return { key: libraryKey(factory), mime: "audio/mpeg" }
        if (!mongoose.isObjectIdOrHexString(id)) throw missing()
        const row = await SoundTracks.findOne({ _id: id, campaignId: reader.campaignId, status: "ready" }).lean()
        if (!row || (!reader.owner && !(await audible(reader.campaignId, id)))) throw missing()
        return row
    }
    const { key, mime } = await locate()
    let object: Awaited<ReturnType<typeof getFileObject>>
    try {
        object = await getFileObject(key)
    } catch (err) {
        const { kind } = storageErrorInfo(err)
        logger.warn({ err, trackId: id, kind }, "Arquivo de som indisponível")
        throw new DomainError(kind === "not_found" ? 404 : 502, "Arquivo de som indisponível. Tente novamente.", "SOUND_FILE")
    }
    try {
        await locate()
    } catch (error) {
        await object.body?.cancel().catch(() => undefined)
        throw error
    }
    return new Response(object.body, {
        headers: {
            "Content-Type": mime,
            ...(object.contentLength ? { "Content-Length": String(object.contentLength) } : {}),
            "Cache-Control": factory ? "private, max-age=31536000, immutable" : "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    })
}

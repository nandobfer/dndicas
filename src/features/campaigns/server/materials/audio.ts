import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { logger } from "@/lib/logger"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { clock } from "../../materials/references"
import { chunkLines, planAudio, sharedAudio, trimHead, trimTail, type BorderSide, type PlannedChunk } from "../../recordings/transcript-chunking"
import type { TranscriptionSegment } from "@/lib/ai/transcribe"
import type { PartDoc } from "../../models/materials"
import { analyze, extract } from "../recordings/transcription/audio"
import { ReaderError } from "./readers/types"

/** Áudio enviado pelo mestre: convertido antes de tudo para um arquivo nosso, e daí em diante o caminho é o da transcrição. */
const exec = promisify(execFile)
const DEMUXERS: Record<string, string> = { "audio/mpeg": "mp3", "audio/mp4": "mov", "audio/wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac", "audio/aac": "aac", "audio/webm": "matroska" }
const inputOf = (file: string, mime: string) => ["-protocol_whitelist", "file", "-f", DEMUXERS[mime]!, "-i", file]
const run = async (command: string, args: string[], timeout: number) => {
    try {
        return (await exec(command, args, { timeout, maxBuffer: 1024 * 1024, killSignal: "SIGKILL" })).stdout
    } catch (error) {
        const { code, killed } = error as { code?: unknown; killed?: boolean }
        if (code === "ENOENT") {
            logger.error({ module: "campaign-materials", command }, "ffmpeg ausente: áudio dos materiais indisponível")
            throw new ReaderError("reader")
        }
        throw new ReaderError(killed ? "timeout" : "corrupted")
    }
}
const durationOf = async (args: string[]) => Math.round(Number((JSON.parse(await run("ffprobe", ["-v", "error", ...args, "-show_entries", "format=duration", "-of", "json"], 60000)) as { format?: { duration?: string } }).format?.duration) * 1000)

export async function openAudio(file: string, mime: string, dir: string) {
    if (!DEMUXERS[mime]) throw new ReaderError("unsupported")
    const out = `${dir}/audio.flac`
    // O teto vale já na conversão: a duração declarada pelo arquivo pode ser falsa.
    await run("ffmpeg", ["-nostdin", "-v", "error", ...inputOf(file, mime), "-map", "0:a:0", "-vn", "-t", String(MATERIAL_LIMITS.audioMs / 1000 + 1), "-ac", "1", "-ar", "16000", "-c:a", "flac", "-threads", "1", out], 1800000)
    const length = await durationOf([out])
    if (!(length > 0)) throw new ReaderError("empty")
    if (length > MATERIAL_LIMITS.audioMs) throw new ReaderError("too-long")
    return { file: out, length }
}

export async function planOf({ file, length }: { file: string; length: number }): Promise<PlannedChunk[]> {
    try {
        return (await planAudio((window, silence) => (window ? analyze(file, length, window, silence) : analyze(file, length)), length)).chunks
    } catch {
        throw new ReaderError("reader")
    }
}
export const audioLabel = (range: Pick<PlannedChunk, "start" | "end">) => `${clock(range.start)} a ${clock(range.end)}`

export async function clipOf(file: string, dir: string, range: PlannedChunk) {
    try {
        return await extract(file, dir, { start: range.start, end: range.end })
    } catch {
        throw new ReaderError("reader")
    }
}

type Row = { start: number; end: number; text: string }
/** Texto da parte e o horário de cada fala, na mesma ordem. */
export const spoken = (rows: readonly Row[]) => ({ text: rows.map((row) => row.text).join("\n"), lines: rows.map(({ start, end, text }) => ({ start, end, text })) })
const sideOf = (part: PartDoc | null | undefined): BorderSide | null => (part?.state === "done" && part.lines?.length ? { timed: !!part.timed, rows: part.lines.map((line) => ({ ...line, corte: false })) } : null)

/** Linhas do trecho, sem repetir o que o vizinho já gravou na borda cortada à força. */
export function rowsOf(range: PlannedChunk, answer: { text: string; segments: readonly TranscriptionSegment[] | null }, previous?: PartDoc | null, next?: PartDoc | null) {
    const timed = !!answer.segments?.length
    let rows = chunkLines(range, answer.text, answer.segments)
    const [before, after] = [sideOf(previous), sideOf(next)]
    if (rows.length && range.forced.start && before) rows = trimHead(rows, timed, before, sharedAudio(range, "head"))
    if (rows.length && range.forced.end && after) rows = trimTail(rows, timed, after, sharedAudio(range, "tail"))
    return { rows, timed }
}

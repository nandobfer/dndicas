import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { createWriteStream } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { Writable } from "node:stream"
import { getFileObject, headFile } from "@/lib/storage/s3"
import { CHUNKING, parseMeanVolume, parseSilences, type Range } from "../../../recordings/transcript-chunking"

/**
 * Áudio da transcrição (DND-101): baixa a faixa pronta (M4A) para um diretório temporário exclusivo, detecta os
 * silêncios e o volume e extrai cada trecho em MP3 mono de 16 kHz. Nunca carrega a faixa inteira em memória.
 */
const exec = promisify(execFile)
const limits = { timeout: 600000, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL" as const }
export class TrackUnavailable extends Error {}

export async function workspace() {
    const dir = await mkdtemp(tmpdir() + "/transcription-")
    return { dir, dispose: () => rm(dir, { recursive: true, force: true }) }
}

/** Baixa a faixa conferindo o tamanho publicado; sem o arquivo esperado, `TrackUnavailable`. */
export async function downloadTrack(key: string, storage: string, bytes: number | undefined, dir: string, signal?: AbortSignal) {
    const size = (await headFile(key, storage)).contentLength
    if (!size || size !== bytes) throw new TrackUnavailable("Faixa indisponível")
    const { body, contentLength } = await getFileObject(key, { target: storage, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000) })
    if (!body || contentLength !== size) {
        await body?.cancel()
        throw new TrackUnavailable("Faixa indisponível")
    }
    const file = dir + "/track.m4a"
    await body.pipeTo(Writable.toWeb(createWriteStream(file, { mode: 0o600 })) as WritableStream<Uint8Array>)
    return file
}

const seconds = (ms: number) => (ms / 1000).toFixed(3)

/** Silêncios (ms, relativos ao início do intervalo) e volume médio de um intervalo da faixa. */
export async function analyze(file: string, length: number, window?: Range, silence: number = CHUNKING.silence) {
    const { stderr } = await exec(
        "ffmpeg",
        [
            "-nostdin",
            "-hide_banner",
            "-nostats",
            ...(window ? ["-ss", seconds(window.start), "-to", seconds(window.end)] : []),
            "-i",
            file,
            "-vn",
            "-af",
            `silencedetect=noise=${CHUNKING.noise}:d=${silence / 1000},volumedetect`,
            "-threads",
            "1",
            "-f",
            "null",
            "-",
        ],
        limits,
    )
    const offset = window?.start ?? 0
    return {
        silences: parseSilences(stderr, (window ? window.end - window.start : length)).map((s) => ({ start: s.start + offset, end: s.end + offset })),
        volume: parseMeanVolume(stderr),
    }
}

/** Extrai o trecho em MP3 mono de 16 kHz (de alguns KB a 1 MB). */
export async function extract(file: string, dir: string, range: Range) {
    const out = `${dir}/chunk-${range.start}.mp3`
    try {
        await exec(
            "ffmpeg",
            ["-nostdin", "-v", "error", "-ss", seconds(range.start), "-to", seconds(range.end), "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", "-threads", "1", out],
            limits,
        )
        return new Uint8Array(await readFile(out))
    } finally {
        await rm(out, { force: true })
    }
}

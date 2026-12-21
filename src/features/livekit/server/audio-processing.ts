import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { createWriteStream } from "node:fs"
import { tmpdir } from "node:os"
import { Writable } from "node:stream"
import { getFileObject, recordingStorage } from "@/lib/storage/s3"
const exec = promisify(execFile)
export class InvalidRecordingAudio extends Error {}
const limits = {
    timeout: 600000,
    maxBuffer: 65536,
    killSignal: "SIGKILL" as const,
}
export async function trimAudio(source: string, out: string, ms: number) {
    const probe = await exec(
        "ffprobe",
        ["-v", "error", "-f", "ogg", "-show_entries", "stream=codec_name,duration", "-of", "json", source],
        limits,
    )
    const streams = JSON.parse(probe.stdout).streams
    if (streams.length !== 1 || streams[0].codec_name !== "opus" || !(ms > 0)) throw new InvalidRecordingAudio("Faixa inválida")
    const length = Math.floor(Math.min(ms, Number(streams[0].duration) * 1000))
    if (!Number.isFinite(length) || length <= 0) throw new InvalidRecordingAudio("Duração inválida")
    await exec(
        "ffmpeg",
        [
            "-nostdin",
            "-v",
            "error",
            "-f",
            "ogg",
            "-i",
            source,
            "-map",
            "0:a:0",
            "-vn",
            "-map_metadata",
            "-1",
            "-af",
            `atrim=end=${length / 1000},asetpts=PTS-STARTPTS`,
            "-ac",
            "1",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "-threads",
            "1",
            "-movflags",
            "+faststart",
            out,
        ],
        limits,
    )
    return length
}
export async function processAudio(target: string, input: string, output: string, ms: number) {
    const dir = await mkdtemp(tmpdir() + "/recording-"),
        source = dir + "/source.ogg",
        out = dir + "/audio.m4a"
    try {
        const { body, contentLength } = await getFileObject(input, {
            target,
            signal: AbortSignal.timeout(120000),
        })
        if (!body || contentLength == null || contentLength > 1024 ** 3) {
            await body?.cancel()
            throw new Error("Leitura de áudio indisponível")
        }
        if (!contentLength) {
            await body.cancel()
            throw new InvalidRecordingAudio("Arquivo vazio")
        }
        await body.pipeTo(Writable.toWeb(createWriteStream(source, { mode: 0o600 })) as WritableStream<Uint8Array>)
        const length = await trimAudio(source, out, ms).catch((error: unknown) => {
                if (
                    error instanceof Error &&
                    "stderr" in error &&
                    /Invalid data found|End of file|Header processing failed/i.test(String(error.stderr))
                )
                    throw new InvalidRecordingAudio("Áudio corrompido")
                throw error
            }),
            bytes = (await stat(out)).size
        await (await recordingStorage(target)).put(output, out, bytes)
        return { length, bytes }
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

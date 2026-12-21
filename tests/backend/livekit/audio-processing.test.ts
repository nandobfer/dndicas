import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { it, expect, vi } from "vitest"
import { trimAudio } from "@/features/livekit/server/audio-processing"
vi.mock("@/lib/storage/s3", () => ({}))
it.skipIf(!process.env.TEST_RECORDING_AUDIO)(
    "corta o tom da pausa fisicamente e conserva apenas áudio",
    async () => {
        const dir = mkdtempSync(tmpdir() + "/test-audio-"),
            source = dir + "/test.ogg",
            out = dir + "/out.m4a"
        try {
            execFileSync("ffmpeg", [
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=880:duration=2",
                "-filter_complex",
                "[0:a][1:a]concat=n=2:v=0:a=1",
                "-c:a",
                "libopus",
                source,
            ])
            expect(await trimAudio(source, out, 2000)).toBe(2000)
            const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", out]).toString()).streams
            expect(streams).toHaveLength(1)
            expect(streams[0].codec_type).toBe("audio")
            expect(Number(streams[0].duration)).toBeCloseTo(2, 1)
            const samples = execFileSync("ffmpeg", ["-v", "error", "-i", out, "-ar", "8000", "-f", "s16le", "-"])
            let crossings = 0
            for (let i = 2; i < samples.length; i += 2) if (samples.readInt16LE(i - 2) < 0 && samples.readInt16LE(i) >= 0) crossings++
            expect(Math.abs(crossings - 880)).toBeLessThan(25)
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    },
    15000,
)

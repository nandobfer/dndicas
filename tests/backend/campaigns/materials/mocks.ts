import { vi } from "vitest"
import type { SessionTranscriptionSettings } from "@/features/ai/session-transcription"
import { defaults, type MaterialReaderSettings } from "@/features/ai/material-reader"

/** Storage em memória e serviços de IA simulados dos materiais (DND-127). */
export const files = new Map<string, Buffer>()
class NotFound extends Error {}
const found = (key: string) => {
    const file = files.get(key)
    if (!file) throw new NotFound()
    return file
}
export const store = {
    getUploadUrl: vi.fn(async (key: string) => `https://storage.test/${key}`),
    headFile: vi.fn(async (key: string) => ({ contentLength: found(key).length })),
    copyFile: vi.fn(async (from: string, to: string) => void files.set(to, found(from))),
    uploadFile: vi.fn(async (key: string, body: Buffer) => void files.set(key, Buffer.from(body))),
    uploadPath: vi.fn(async (key: string, path: string) => void files.set(key, await (await import("node:fs/promises")).readFile(path))),
    deleteFile: vi.fn(async (key: string) => void files.delete(key)),
    getFileObject: vi.fn(async (key: string, { range }: { range?: string } = {}) => {
        const file = found(key)
        const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? "")
        const part = match ? file.subarray(Number(match[1]), match[2] ? Number(match[2]) + 1 : undefined) : file
        return { body: new Response(new Uint8Array(part)).body, contentLength: part.length, contentRange: match ? `bytes ${match[1]}-${Number(match[1]) + part.length - 1}/${file.length}` : undefined }
    }),
    storageErrorInfo: (error: unknown) => ({ kind: error instanceof NotFound ? "not_found" : "network" }),
}

export const ai = {
    settings: { ...defaults } as MaterialReaderSettings,
    available: true,
    /** Transcrição, quando a situação dela é diferente da do Leitor. */
    speech: null as boolean | null,
    /** Introdução antes dos trechos, em ms: os mesmos clipes começam mais tarde. */
    intro: 0,
    generate: vi.fn(),
    transcribe: vi.fn(),
    fetch: vi.fn(),
}
export const resetAi = () => {
    files.clear()
    ai.available = true
    ai.speech = null
    ai.intro = 0
    ai.settings = { ...defaults, attempts: 2, concurrency: 1, reader: { ...defaults.reader, enabled: true, provider: "openai", model: "visao" } }
}
export const readerModule = {
    loadMaterialReader: async () => ({ settings: ai.settings, isDefault: false, updatedAt: null }),
    readerAvailability: async () => ({ available: ai.available, reason: null }),
}
const transcription = { enabled: true, provider: "openai", model: "fala", modo: "transcription", fallbacks: [], timeoutSeconds: 60 } as unknown as SessionTranscriptionSettings["transcription"]
export const speechModule = {
    loadSessionTranscription: async () => ({ settings: { transcription }, isDefault: false, updatedAt: null }),
    transcriptionAvailability: async () => ({ available: ai.speech ?? ai.available, reason: null }),
}
export const stream = { generateAiText: ai.generate }
export const speech = { transcribeAudio: ai.transcribe }
/** O corte e a conversão são do ffmpeg; aqui o áudio tem dois trechos de 20 s. */
export const audio = async (original: () => Promise<typeof import("@/features/campaigns/server/materials/audio")>) => ({
    ...(await original()),
    openAudio: async (file: string) => ({ file, length: 40000 + ai.intro }),
    planOf: async () => Array.from({ length: 2 + ai.intro / 20000 }, (_, i) => i).map((i) => ({ start: i * 20000, end: (i + 1) * 20000, own: { start: i * 20000, end: (i + 1) * 20000 }, forced: { start: false, end: false } })),
    clipOf: async (_file: string, _dir: string, range: { start: number }) => Buffer.from(`trecho ${range.start - ai.intro}`),
})

export const vision = (over: Record<string, unknown> = {}) => JSON.stringify({ text: "", unreadable: false, headings: [], tables: [], description: "", map: false, ...over })
type Call = { instructions: string; prompt: string; files?: unknown[]; consumption: { origin: string; subject: string } }
export const callsOf = (kind: "vision" | "category" | "conflicts") =>
    ai.generate.mock.calls.map(([call]) => call as Call).filter((call) => (kind === "vision" ? !!call.files : !call.files && call.instructions.includes(kind === "category" ? "Escolha a categoria" : "divergências reais")))

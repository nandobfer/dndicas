import { readerAvailability } from "@/features/ai/server/material-reader"
import { loadSessionTranscription, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import type { SessionTranscriptionSettings } from "@/features/ai/session-transcription"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { logger } from "@/lib/logger"
import { jsonOf } from "../../analysis/schema"
import type { MaterialFailure, PartNeed } from "../../materials/constants"
import { visionSchema, type VisionOutput } from "../../materials/schema"
import type { Heading } from "../../materials/structure"
import { cleanText, foldText, phrasePattern, titleLines } from "../../materials/text"
import { parts, versions, type PartDoc, type VersionDoc } from "../../models/materials"
import { mayRead } from "./access"
import { clipOf, openAudio, rowsOf, spoken } from "./audio"
import { downloadVersion } from "./files"
import { alive, commit, countsOf, LostLease, partId, readBefore, reuse, sha256, textFields, visionHash, type Job } from "./job"
import { pictureOf } from "./pictures"
import { visionInstructions, visionPrompt } from "./prompts"
import { createReader, type Reader } from "./readers/reader-pool"
import { ReaderError } from "./readers/types"
import { notifyMaterials } from "./realtime"

const backoff = (attempts: number) => Math.min(60000, 1000 * 2 ** Math.max(0, attempts))
/** Falhas seguidas que indicam o serviço fora do ar: para de insistir e devolve a decisão ao mestre. */
const STREAK = 6

class Stop extends Error {
    constructor(readonly code: MaterialFailure) {
        super(code)
    }
}

/** Uma chamada de texto do agente "Leitor de materiais". A mensagem do provedor nunca sai daqui. */
export async function askReader(job: Job, input: { instructions: string; prompt: string; key: string; origin: "campaign-material-reading" | "campaign-material-review"; files?: { data: Uint8Array; mediaType: string }[] }): Promise<string> {
    const agent = job.settings.reader
    if (!agent.provider || !agent.model) throw new Stop("unavailable")
    const timeout = AbortSignal.timeout(job.settings.timeoutSeconds * 1000)
    const { generateAiText } = await import("@/lib/ai/stream")
    try {
        const { text } = await generateAiText({
            provider: agent.provider,
            model: agent.model,
            agent: agent.agent,
            variant: agent.variant,
            temperature: agent.temperature,
            maxOutputTokens: agent.maxOutputTokens,
            instructions: input.instructions,
            prompt: input.prompt,
            ...(input.files ? { files: input.files } : {}),
            title: "Leitor de materiais",
            signal: AbortSignal.any([job.signal, timeout]),
            endUser: aiEndUserOf(job.version.createdBy),
            consumption: { origin: input.origin, subject: job.version._id },
            consumptionKey: input.key,
            // `dispatch` impede as repetições internas da SDK e tira o texto do erro do log.
            dispatch: async () => {},
        })
        return text
    } catch {
        alive(job)
        throw new ReaderError(timeout.aborted ? "timeout" : "provider")
    } finally {
        alive(job)
    }
}

/** Antes de cada chamada paga: a posse, a campanha e o acesso do mestre ainda valem? */
export async function clearance(job: Job) {
    alive(job)
    if (!(await versions().findOne({ _id: job.version._id, claim: job.claim }, { projection: { _id: 1 } }))) throw new LostLease()
    if (!(await mayRead(job.version.campaignId, job.version.createdBy))) throw new Stop("access")
}

/** O que a IA ainda precisa ler desta versão, parte por parte. Uma parte concluída nunca é chamada de novo. */
export async function readWithAi(job: Job) {
    const { version, settings } = job
    const audio = version.kind === "audio"
    const speech = audio ? (await loadSessionTranscription()).settings.transcription : null
    const stop = async (code: MaterialFailure) => commit(job, { phase: "finish", failure: code })
    if (!(speech ? await transcriptionAvailability(speech) : await readerAvailability(settings)).available) return stop("unavailable")

    const pending = () => parts().find({ version: version._id, state: "pending" }).sort({ n: 1 }).project<Pick<PartDoc, "n" | "next">>({ n: 1, next: 1 }).toArray()
    let queue = (await pending()).filter((part) => part.next <= Date.now())
    if (queue.length) {
        const source = await sourceOf(job, queue.length > 0)
        let streak = 0
        let halted: MaterialFailure | null = null
        const lane = async () => {
            for (;;) {
                if (halted || Date.now() > job.slice) return
                const next = queue.shift()
                if (!next) return
                const part = await parts().findOne({ _id: partId(version._id, next.n), state: "pending" })
                if (!part) continue
                try {
                    await source.read(part, speech)
                    streak = 0
                } catch (error) {
                    alive(job)
                    if (error instanceof LostLease) throw error
                    if (error instanceof Stop) {
                        halted = error.code
                        return
                    }
                    const code = error instanceof ReaderError ? error.code : "internal"
                    await failed(job, part, code)
                    if (++streak >= STREAK) halted = code
                }
            }
        }
        try {
            // O áudio vai em série: a borda de um trecho é conferida com o anterior.
            const results = await Promise.allSettled(Array.from({ length: audio ? 1 : settings.concurrency }, lane))
            const lost = results.find((result) => result.status === "rejected")
            if (lost) throw lost.reason
        } finally {
            queue = []
            await source.close()
        }
        if (halted) return stop(halted)
    }
    const open = await pending()
    if (!open.length) return commit(job, { phase: "finish" }, undefined, ["failure"])
    await commit(job, { next: Math.max(Date.now(), Math.min(...open.map((part) => part.next))) })
}

async function sourceOf(job: Job, needed: boolean) {
    const { version } = job
    const file = needed ? await downloadVersion(version, job.dir, job.signal) : ""
    let reader: Reader | null = null
    if (version.kind === "audio") {
        const audio = await openAudio(file, version.mime, job.dir)
        return { read: (part: PartDoc, speech: SessionTranscriptionSettings["transcription"] | null) => transcribe(job, part, audio.file, speech!), close: async () => {} }
    }
    const open = async () => {
        if (version.kind !== "pdf") return null
        reader = createReader(job.signal)
        await reader.run({ type: "open", file, kind: "pdf" })
        return reader
    }
    await open()
    return {
        read: async (part: PartDoc) => {
            let picture: Awaited<ReturnType<typeof pictureOf>>
            try {
                picture = await pictureOf(version, file, part.n, reader)
            } catch (error) {
                alive(job)
                // Um leitor encerrado pelo prazo não volta sozinho.
                await reader?.close()
                await open()
                throw error
            }
            await look(job, part, picture)
        },
        close: async () => void (await reader?.close()),
    }
}

/** Um resultado só vale para quem ainda tem a posse e para a parte ainda aberta. */
async function store(job: Job, part: PartDoc, set: Partial<PartDoc>, unset: (keyof PartDoc)[]) {
    await commit(job, {}, async (session) => {
        await parts().updateOne({ _id: part._id, state: "pending" }, { $set: { ...set, updatedAt: Date.now() }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}) }, { session })
    })
    await commit(job, await countsOf(job.version._id))
    await notifyMaterials(job.version.campaignId, job.version.createdBy)
}
async function failed(job: Job, part: PartDoc, code: MaterialFailure) {
    const attempts = part.attempts + 1
    const final = attempts >= job.settings.attempts
    logger.warn({ module: "campaign-materials", version: job.version._id, part: part.n, code, attempts }, "Leitura de uma parte do material falhou.")
    await store(job, part, final ? { state: "failed", attempts, failure: code } : { attempts, failure: code, next: Date.now() + backoff(attempts) }, [])
}

async function look(job: Job, part: PartDoc, picture: { data: Uint8Array; mediaType: string }) {
    const need = part.need as Extract<PartNeed, "ocr" | "vision">
    const inputHash = visionHash(need, picture.data, part.text)
    const known = await reuse(job.version, inputHash)
    if (known) return store(job, part, known, ["need", "failure"])
    await clearance(job)
    const answer = await askReader(job, { instructions: visionInstructions(job.settings.reader.instructions), prompt: visionPrompt(need), key: `material:${part._id}:${job.claim}:${part.attempts}`, origin: "campaign-material-reading", files: [picture] })
    const output = visionSchema.safeParse(jsonOf(answer)).data
    if (!output) throw new ReaderError("invalid")
    await store(job, part, { ...readingOf(job.version.kind, part, need, output), inputHash }, ["need", "failure"])
}

/**
 * O texto do arquivo nunca é trocado pelo da IA: numa página mista, o que ela leu entra depois dele, a partir de `aiFrom`, sem
 * as linhas repetidas. Título e tabela só entram quando estão no texto.
 */
export function readingOf(kind: VersionDoc["kind"], part: Pick<PartDoc, "text" | "headings" | "tables">, need: "ocr" | "vision", output: VisionOutput): Partial<PartDoc> {
    const description = cleanText(output.description).replace(/\n+/g, " ")
    const visual = description || output.map ? { visual: { description, map: output.map } } : {}
    if (need === "vision") return { state: "done", ...visual }
    const native = part.text
    const own = new Set(foldText(native).split("\n"))
    const read = native ? cleanText(cleanText(output.text).split("\n").filter((line) => !line || !own.has(foldText(line))).join("\n")) : cleanText(output.text)
    const text = native && read ? `${native}\n\n${read}` : native || read
    const folded = foldText(text)
    // O lugar é o do título do arquivo ou, sem ele, o da linha que é só o título. Na dúvida entre várias, fica só a página.
    const locate = (titles: readonly string[], before: readonly { title: string; start: number | null }[]) => {
        const list = titles.map((title) => cleanText(title).replace(/\n+/g, " ")).filter((title) => title && new RegExp(phrasePattern(title)).test(folded))
        return list.flatMap((title, i) => {
            const same = (row: string) => foldText(row) === foldText(title)
            // Só o rótulo é encurtado: a linha é procurada pelo título inteiro.
            const label = title.slice(0, 160).trim()
            const nth = list.slice(0, i).filter(same).length
            const own = before.flatMap((row) => (row.start !== null && foldText(row.title) === foldText(label) ? [row.start] : []))
            const places = own.length ? own : titleLines(text, title)
            // Repetido na página tantas vezes quantas a IA o listou: cada um no seu lugar.
            if (places.length > 1 && places.length === list.filter(same).length) return [{ title: label, start: places[nth]! }]
            return nth ? [] : [{ title: label, start: places.length === 1 ? places[0]! : null }]
        })
    }
    const added = <T extends { start: number | null }>(before: readonly T[], found: readonly T[]) => [...before, ...found.filter(({ start }) => start === null || !before.some((row) => row.start === start))]
    const seen = locate(output.headings, part.headings)
    const marks = {
        headings: added(
            part.headings.map((heading): Heading => (seen.some(({ start }) => start === heading.start) ? { ...heading, ai: true } : heading)),
            seen.map((heading): Heading => ({ ...heading, level: 2, ai: true })),
        ),
        tables: added(part.tables, locate(output.tables, part.tables)),
    }
    // Nenhum texto além do que já estava no arquivo: a página continua sendo dele, com os títulos e as tabelas reconhecidos.
    if (native && !read) return { state: "done", ...marks, ...visual }
    if (!text && !description) return { state: output.unreadable || kind === "image" ? "unreadable" : "done", method: "ocr" }
    return {
        state: output.unreadable && !text ? "unreadable" : "done",
        method: "ocr",
        ...textFields(text),
        ...(native ? { aiFrom: native.length + 2 } : {}),
        ...marks,
        ...visual,
    }
}

async function transcribe(job: Job, part: PartDoc, file: string, cfg: SessionTranscriptionSettings["transcription"]) {
    const range = part.range!
    const clip = await clipOf(file, job.dir, range)
    const inputHash = sha256("transcription", clip)
    // O mesmo trecho em outra versão poupa a chamada, mas os horários e as bordas são os desta.
    const heard = (await readBefore(job.version, inputHash))?.heard ?? (await hear(job, part, clip, cfg))
    const [previous, next] = await Promise.all([-1, 1].map((step) => parts().findOne({ _id: partId(part.version, part.n + step) })))
    const { rows, timed } = rowsOf(range, heard, previous, next)
    const { text, lines } = spoken(rows)
    await store(job, part, { state: "done", method: "transcription", ...textFields(text), lines, timed, heard, inputHash }, ["need", "failure"])
}

async function hear(job: Job, part: PartDoc, clip: Uint8Array, cfg: SessionTranscriptionSettings["transcription"]): Promise<NonNullable<PartDoc["heard"]>> {
    await clearance(job)
    const { transcribeAudio } = await import("@/lib/ai/transcribe")
    const answer = await transcribeAudio({
        audio: clip,
        mediaType: "audio/mpeg",
        primary: { provider: cfg.provider!, model: cfg.model!, mode: cfg.modo },
        fallbacks: cfg.fallbacks.filter((choice) => choice.provider && choice.model).map((choice) => ({ provider: choice.provider!, model: choice.model!, mode: choice.modo })),
        timeoutMs: cfg.timeoutSeconds * 1000,
        signal: job.signal,
        endUser: aiEndUserOf(job.version.createdBy),
        consumption: { origin: "campaign-material-transcription", key: `material:${part._id}:${job.claim}:${part.attempts}`, subject: job.version._id },
    })
    if (!answer.ok) {
        if (answer.code === "aborted") throw new LostLease()
        throw answer.code === "unavailable" ? new Stop("unavailable") : new ReaderError(answer.code)
    }
    return { text: answer.text, segments: answer.segments?.map(({ text, start, end }) => ({ text, start, end })) ?? null }
}

import { MATERIAL_LIMITS as L, type MaterialFailure } from "../../materials/constants"
import type { PartDoc } from "../../models/materials"
import { materials, parts, versions } from "../../models/materials"
import { downloadVersion } from "./files"
import { audioLabel, openAudio, planOf } from "./audio"
import { alive, commit, countsOf, hasReusable, partId, reuse, textFields, visionHash, type Job } from "./job"
import { inspectImage, pictureOf } from "./pictures"
import { createReader, type Reader } from "./readers/reader-pool"
import { ReaderError, type ReaderKind, type ReadUnit } from "./readers/types"
import { notifyMaterials } from "./realtime"
import { linkName } from "./uploads"

const BATCH = 10

/**
 * Leitura local (sem custo): divide o material em partes e grava o texto de cada uma. A retomada lê só as partes que ainda não
 * existem. Uma página com defeito vira falha dela, não do livro.
 */
export async function openVersion(job: Job) {
    const { version } = job
    const file = await downloadVersion(version, job.dir, job.signal)
    alive(job)
    if (version.kind === "image") {
        await inspectImage(file)
        await save(job, [draft(job, 1, { kind: "image", label: "Imagem", text: "", need: "ocr" })], 1)
    } else if (version.kind === "audio") {
        const audio = await openAudio(file, version.mime, job.dir)
        const chunks = await planOf(audio)
        if (!chunks.length) throw new ReaderError("empty")
        await save(job, chunks.map((range, i) => ({ ...draft(job, i + 1, { kind: "audio", label: audioLabel(range), text: "", need: "transcription" }), range })), chunks.length)
    } else await readDocument(job, file)
    await decide(job)
}

function draft(job: Job, n: number, unit: ReadUnit, failure?: MaterialFailure): PartDoc {
    const { _id, campaignId } = job.version
    return {
        _id: partId(_id, n),
        campaignId,
        version: _id,
        n,
        kind: unit.kind,
        label: unit.label,
        ...(unit.printed ? { printed: unit.printed } : {}),
        ...textFields(unit.text),
        headings: unit.headings ?? [],
        tables: unit.tables ?? [],
        ...(unit.row !== undefined ? { row: unit.row } : {}),
        ...(unit.cut ? { cut: unit.cut } : {}),
        ...(unit.line ? { line: unit.line } : {}),
        ...(unit.overlap ? { overlap: unit.overlap } : {}),
        // Com texto do arquivo e uma figura (`vision`), o texto já vale enquanto a descrição não chega.
        state: failure ? "failed" : unit.need ? "pending" : "done",
        ...(unit.need ? { need: unit.need } : {}),
        ...(unit.text ? { method: "native" as const } : {}),
        ...(failure ? { failure } : {}),
        attempts: 0,
        next: 0,
        updatedAt: Date.now(),
    }
}

async function save(job: Job, docs: PartDoc[], total: number) {
    await commit(job, { total }, async (session) => {
        if (docs.length) await parts().bulkWrite(docs.map((doc) => ({ updateOne: { filter: { _id: doc._id }, update: { $setOnInsert: doc }, upsert: true } })), { session })
    })
    const progress = await countsOf(job.version._id)
    await commit(job, progress)
    await notifyMaterials(job.version.campaignId, job.version.createdBy)
}

async function readDocument(job: Job, file: string) {
    const { version } = job
    const kind: ReaderKind = version.kind === "sheet" ? (version.mime === "text/csv" ? "csv" : "xlsx") : (version.kind as ReaderKind)
    let reader = createReader(job.signal)
    try {
        const opened = await reader.run({ type: "open", file, kind })
        if (!opened.total) throw new ReaderError("empty")
        if (opened.total > L.parts) throw new ReaderError("too-long")
        await commit(job, { total: opened.total, outline: opened.outline })
        if (version.origin === "link" && opened.title)
            // O endereço era só um nome provisório; o que o mestre escreveu nunca é trocado.
            await materials().updateOne({ _id: version.material, revision: 1, title: linkName(version.address!) }, { $set: { title: opened.title.slice(0, L.title) } })
        const known = new Set((await parts().find({ version: version._id }).project<{ n: number }>({ n: 1 }).toArray()).map((part) => part.n))
        const reusable = version.kind === "pdf" && (await hasReusable(version))
        for (let from = 1; from <= opened.total; from += BATCH) {
            alive(job)
            const to = Math.min(from + BATCH - 1, opened.total)
            const missing = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((n) => !known.has(n))
            if (!missing.length) continue
            const docs: PartDoc[] = []
            try {
                const units = await reader.run({ type: "read", from, to })
                for (const n of missing) docs.push(draft(job, n, units[n - from]!))
            } catch {
                alive(job)
                // Uma das páginas tem defeito: abre de novo e lê uma por uma, para perder só ela.
                docs.length = 0
                for (const n of missing) {
                    try {
                        const [unit] = await reader.run({ type: "read", from: n, to: n })
                        docs.push(draft(job, n, unit!))
                    } catch (error) {
                        alive(job)
                        docs.push(draft(job, n, { kind: "page", label: `Página ${n}`, text: "" }, error instanceof ReaderError ? error.code : "reader"))
                        await reader.close()
                        reader = createReader(job.signal)
                        await reader.run({ type: "open", file, kind })
                    }
                }
            }
            if (reusable) for (const doc of docs) if (doc.need) await copyReading(job, doc, file, reader)
            await save(job, docs, opened.total)
        }
    } finally {
        await reader.close()
    }
}

/** Página igual à de outra versão: aproveita a leitura já paga. */
async function copyReading(job: Job, doc: PartDoc, file: string, reader: Reader) {
    try {
        const picture = await pictureOf(job.version, file, doc.n, reader)
        const known = await reuse(job.version, visionHash(doc.need!, picture.data, doc.text))
        if (!known) return
        Object.assign(doc, known)
        delete doc.need
    } catch {
        alive(job)
    }
}

/** A leitura paga começa sozinha só até o limite do lote inteiro; acima dele, o mestre vê a estimativa e confirma. */
async function decide(job: Job) {
    const { version, settings } = job
    const { counts, pending } = await countsOf(version._id)
    let start = !!version.ai && counts.waiting > 0
    let auto = version.auto
    if (!start && counts.waiting) {
        const [used] = await versions()
            .aggregate<{ pages: number; seconds: number }>([{ $match: { campaignId: version.campaignId, batch: version.batch, _id: { $ne: version._id } } }, { $group: { _id: null, pages: { $sum: "$auto.pages" }, seconds: { $sum: "$auto.seconds" } } }])
            .toArray()
        start = (used?.pages ?? 0) + pending.pages <= settings.automaticPages && (used?.seconds ?? 0) + pending.seconds <= settings.automaticMinutes * 60
        if (start) auto = pending
    }
    await commit(job, { counts, pending, attempts: 0, phase: start ? "ai" : "finish", ...(start ? { ai: true } : {}), ...(auto ? { auto } : {}) })
}

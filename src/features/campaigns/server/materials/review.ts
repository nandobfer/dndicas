import { readerAvailability } from "@/features/ai/server/material-reader"
import { logger } from "@/lib/logger"
import { jsonOf } from "../../analysis/schema"
import { classifyOutputSchema, conflictOutputSchema } from "../../materials/schema"
import { foldText, locateQuote } from "../../materials/text"
import { conflicts, materials, parts, versions, type ConflictDoc, type ConflictSide, type PartDoc } from "../../models/materials"
import { countClassified } from "../preparation-telemetry"
import { askReader, clearance } from "./ai"
import { alive, commit, LostLease, sha256, type Job } from "./job"
import { classifyInstructions, classifyPrompt, conflictInstructions, conflictPrompt } from "./prompts"

/**
 * Revisão com IA, uma vez por versão e só com texto já lido: sugere a categoria e aponta divergências com os outros
 * materiais. É um complemento: uma falha aqui não falha a leitura.
 */
const PAIRS = 16
const EXCERPT = 700
/** Um nome que aparece em toda parte (o reino, o herói) não ajuda a achar divergências. */
const COMMON_NAME = 12

export type Digest = Pick<PartDoc, "n" | "text" | "names" | "headings">

export async function reviewVersion(job: Job, read: readonly Digest[]) {
    const { settings } = job
    // Limite automático zerado: nada pago roda sem o mestre pedir.
    if (!job.version.ai && !settings.automaticPages && !settings.automaticMinutes) return
    if (!read.some((part) => part.text.length > 200) || !(await readerAvailability(settings)).available) return
    try {
        if (!job.version.classified) await classify(job, read)
        if (!job.version.compared) await compare(job, read)
    } catch (error) {
        alive(job)
        if (error instanceof LostLease) throw error
        logger.warn({ module: "campaign-materials", version: job.version._id }, "Revisão do material não foi concluída.")
        const { classified } = job.version
        await commit(job, { classified: true, compared: "failed" })
        if (!classified) countClassified(job.version.kind, "error")
    }
}

async function classify(job: Job, read: readonly Digest[]) {
    const { version } = job
    let found: "ok" | "error" | undefined
    const material = await materials().findOne({ _id: version.material })
    if (material?.categoryBy === "suggested") {
        await clearance(job)
        const answer = await askReader(job, {
            instructions: classifyInstructions,
            prompt: classifyPrompt(version.name, read.flatMap((part) => part.headings.map((heading) => heading.title)), read.map((part) => part.text).join("\n").slice(0, 6000)),
            key: `material:${version._id}:category:${job.claim}`,
            origin: "campaign-material-review",
        })
        const category = classifyOutputSchema.safeParse(jsonOf(answer)).data?.category
        found = category ? "ok" : "error"
        // Condicionado à escolha: o mestre pode ter corrigido durante a chamada.
        if (category) await materials().updateOne({ _id: version.material, categoryBy: "suggested" }, { $set: { category } })
    }
    await commit(job, { classified: true })
    if (found) countClassified(version.kind, found)
}

type Pair = { code: string; name: string; a: Side; b: Side }
type Side = { material: string; version: string; part: number; text: string; excerpt: string }

async function compare(job: Job, read: readonly Digest[]) {
    const pairs = await pairsOf(job, read)
    if (pairs.length) {
        await clearance(job)
        const answer = await askReader(job, { instructions: conflictInstructions, prompt: conflictPrompt(pairs.map(({ code, name, a, b }) => ({ code, name, a: a.excerpt, b: b.excerpt }))), key: `material:${job.version._id}:conflicts:${job.claim}`, origin: "campaign-material-review" })
        const found = conflictOutputSchema.safeParse(jsonOf(answer)).data
        if (!found) return commit(job, { compared: "failed" })
        const docs = found.conflicts.flatMap((row) => conflictOf(job.version.campaignId, pairs.find((pair) => pair.code === row.pair), row))
        if (docs.length)
            return commit(job, { compared: "done" }, async (session) => {
                await conflicts().bulkWrite(docs.map((doc) => ({ updateOne: { filter: { _id: doc._id }, update: { $setOnInsert: doc }, upsert: true } })), { session })
            })
    }
    await commit(job, { compared: "done" })
}

/** Uma citação que não está na fonte, palavra por palavra, derruba a divergência. */
export function conflictOf(campaignId: string, pair: Pair | undefined, row: { topic: string; quoteA: string; quoteB: string }): ConflictDoc[] {
    if (!pair) return []
    const side = ({ text, excerpt: _excerpt, ...at }: Side, quote: string): ConflictSide | null => {
        const range = locateQuote(text, quote)
        return range && { ...at, ...range, quote: text.slice(range.start, range.end) }
    }
    const [a, b] = [side(pair.a, row.quoteA), side(pair.b, row.quoteB)]
    if (!a || !b || foldText(a.quote) === foldText(b.quote)) return []
    const now = Date.now()
    const keys = [a, b].map((one) => `${one.version}:${one.part}:${foldText(one.quote).replace(/\s+/g, " ")}`).sort()
    return [{ _id: sha256(keys.join("\n")), campaignId, topic: row.topic, a, b, revision: 1, createdAt: now, updatedAt: now }]
}

function around(text: string, name: string) {
    const at = Math.max(0, foldText(text).replace(/\s/g, " ").indexOf(name))
    const from = Math.max(0, at - EXCERPT / 2)
    return text.slice(from, from + EXCERPT)
}

/** Pares de trechos, de materiais diferentes, que citam o mesmo nome. Os nomes mais raros vêm primeiro. */
async function pairsOf(job: Job, read: readonly Digest[]): Promise<Pair[]> {
    const { version } = job
    const mine = new Map<string, Digest[]>()
    for (const part of read) for (const name of part.names) mine.set(name, [...(mine.get(name) ?? []), part])
    const names = [...mine].filter(([, list]) => list.length <= COMMON_NAME).map(([name]) => name).slice(0, 2000)
    if (!names.length) return []
    const others = await currentVersions(version.campaignId, version.material!)
    if (!others.size) return []
    const rows = await parts()
        .find({ campaignId: version.campaignId, version: { $in: [...others.keys()] }, names: { $in: names } })
        .project<Pick<PartDoc, "version" | "n" | "text" | "names">>({ version: 1, n: 1, text: 1, names: 1 })
        .limit(400)
        .toArray()
    const theirs = new Map<string, typeof rows>()
    for (const row of rows) for (const name of row.names) if (mine.has(name)) theirs.set(name, [...(theirs.get(name) ?? []), row])
    const seen = new Set<string>()
    const out: Pair[] = []
    const ranked = [...theirs].filter(([, list]) => list.length <= COMMON_NAME).sort(([x, a], [y, b]) => a.length * mine.get(x)!.length - b.length * mine.get(y)!.length || y.length - x.length)
    for (const [name, list] of ranked)
        for (const other of list.slice(0, 2)) {
            const own = mine.get(name)![0]!
            const key = `${own.n}:${other.version}:${other.n}`
            if (seen.has(key)) continue
            seen.add(key)
            out.push({
                code: `P${out.length + 1}`,
                name,
                a: { material: version.material!, version: version._id, part: own.n, text: own.text, excerpt: around(own.text, name) },
                b: { material: others.get(other.version)!, version: other.version, part: other.n, text: other.text, excerpt: around(other.text, name) },
            })
            if (out.length === PAIRS) return out
        }
    return out
}

/** Versão atual de cada outro material da campanha: id da versão → id do material. */
export async function currentVersions(campaignId: string, except?: string): Promise<Map<string, string>> {
    const list = await materials().find({ campaignId, movedTo: { $exists: false }, ...(except ? { _id: { $ne: except } } : {}) }).project<{ _id: string; current: number }>({ current: 1 }).toArray()
    const current = new Map(list.map((material) => [material._id, material.current]))
    const rows = await versions().find({ campaignId, material: { $in: [...current.keys()] }, state: { $nin: ["uploading", "removing"] } }).project<{ _id: string; material: string; version: number }>({ material: 1, version: 1 }).toArray()
    return new Map(rows.filter((row) => current.get(row.material) === row.version).map((row) => [row._id, row.material]))
}

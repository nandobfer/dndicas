import type { VersionState } from "../../materials/constants"
import { SIMILAR, similarity, sketchOf, suggestCategory } from "../../materials/compare"
import { buildMarks } from "../../materials/structure"
import type { VersionCounts } from "../../materials/types"
import { marks, materials, parts, versions, type PartDoc } from "../../models/materials"
import { preparationFailure } from "../../preparation-telemetry-catalog"
import { materialEnded } from "../preparation-telemetry"
import { commit, countsOf, type Job } from "./job"
import { currentVersions, reviewVersion } from "./review"

/** Resultado da leitura pelas partes. Partes à espera da IA seguram a versão em `waiting`, com o texto lido já pesquisável. */
export function outcomeOf(counts: VersionCounts): VersionState {
    if (counts.waiting) return "waiting"
    if (!counts.done) return "failed"
    return counts.failed ? "partial" : "ready"
}

/** Estrutura, semelhança e versão atual, a partir do que foi lido. Refeita quando a leitura avança. */
export async function finishVersion(job: Job) {
    const id = job.version._id
    const read = await parts()
        .find({ version: id })
        .sort({ n: 1 })
        .project<Pick<PartDoc, "n" | "kind" | "label" | "text" | "printed" | "headings" | "tables" | "visual" | "names">>({ n: 1, kind: 1, label: 1, text: 1, printed: 1, headings: 1, tables: 1, visual: 1, names: 1 })
        .toArray()
    const list = buildMarks(read, job.version.outline)
    const sketch = sketchOf(read.map((part) => part.text))
    await commit(job, { sketch }, async (session) => {
        await marks().deleteMany({ version: id }, { session })
        if (list.length) await marks().insertMany(list.map((mark, order) => ({ ...mark, _id: `${id}:${order}`, campaignId: job.version.campaignId, version: id, order })), { session })
    })
    const { counts, pending } = await countsOf(id)
    await describe(job, read, sketch)
    if (counts.done) await promote(job)
    await reviewVersion(job, read)
    const state = outcomeOf(counts)
    const failure = state === "failed" ? (job.version.failure ?? (counts.failed ? ((await parts().findOne({ version: id, state: "failed" }))?.failure ?? "internal") : "empty")) : state === "waiting" ? job.version.failure : undefined
    const { metered } = job.version
    await commit(job, { state, counts, pending, readAt: Date.now(), ...(failure ? { failure } : {}) }, undefined, ["metered", ...(failure ? [] : ["failure" as const])])
    if (state === "partial") materialEnded(job.version.kind, { metered }, "partial", await brokenPart(id))
    else if (state !== "waiting") materialEnded(job.version.kind, { metered }, state === "ready" ? "ok" : "error", failure)
}

/** Por que ficou incompleta, só para a coleta. Entre vários motivos, vale o técnico. */
async function brokenPart(version: string) {
    const codes = await parts().distinct("failure", { version, state: "failed" }).catch(() => [])
    return codes.find((code) => code && !preparationFailure(code).refused) ?? codes[0] ?? "internal"
}

/** Categoria provável e "parece outra versão de…". Só sugestões: a escolha do mestre fica. */
async function describe(job: Job, read: readonly Pick<PartDoc, "text">[], sketch: number[]) {
    const { version } = job
    const material = await materials().findOne({ _id: version.material })
    if (!material) return
    if (material.categoryBy === "suggested" && !version.classified) {
        const category = suggestCategory(version.kind, `${version.folder} ${version.name} ${material.title}`, read.slice(0, 12).map((part) => part.text).join("\n"))
        await materials().updateOne({ _id: material._id, categoryBy: "suggested" }, { $set: { category } })
    }
    if (material.similar || material.latest > 1) return
    const others = await currentVersions(version.campaignId, material._id)
    const rows = await versions().find({ _id: { $in: [...others.keys()] }, sketch: { $exists: true } }).project<{ material: string; sketch: number[] }>({ material: 1, sketch: 1 }).toArray()
    const best = rows
        .filter((row) => !material.dismissed?.includes(row.material))
        .map((row) => ({ id: row.material, score: similarity(sketch, row.sketch) }))
        .sort((a, b) => b.score - a.score)[0]
    if (best && best.score >= SIMILAR) await materials().updateOne({ _id: material._id, similar: { $exists: false }, dismissed: { $ne: best.id } }, { $set: { similar: best.id } })
}

/** A versão nova assume só quando tem conteúdo legível, e uma vez: se o mestre voltar à antiga, ela fica. */
async function promote(job: Job) {
    const { version } = job
    if (version.promoted) return
    await commit(job, { promoted: true }, async (session) => {
        await materials().updateOne({ _id: version.material, current: { $lt: version.version! } }, { $set: { current: version.version!, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    })
}

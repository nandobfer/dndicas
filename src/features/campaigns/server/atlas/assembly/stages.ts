import { foundIn } from "../../../atlas/assembly"
import { ASSEMBLY_LIMITS as L, pagesAnswerSchema, placesAnswerSchema } from "../../../atlas/assembly-schema"
import { atlasPages, blankPlacement, pageId, placements, type AtlasPageDoc } from "../../../models/atlas-assembly"
import { CHARS_PER_TOKEN } from "../../structure/costs"
import { ask, commit, progress, type AssemblyJob } from "./job"
import { loadMapPages, loadPlaces, loadPlan, placelessScenes, type PlaceText } from "./context"
import { mapsInstructions, mapsPrompt, placesInstructions, placesPrompt } from "./prompts"

/** Os pedidos de texto da montagem (DND-155). Só vai para a IA o que é novo ou mudou desde a última leitura. */

const bookOf = (places: readonly PlaceText[]) => places.map((place, i) => ({ code: `L${i + 1}`, id: place.id, title: place.title, place }))
const chunk = <T>(list: readonly T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** O que ainda falta ler, para o trabalho e para a estimativa. */
export async function pendingReading(campaignId: string, scenes: readonly { id: string; digest: string }[]) {
    const places = await loadPlaces(campaignId)
    const known = new Map((await placements().find({ campaignId }, { projection: { entryId: 1, digest: 1 } }).toArray()).map((row) => [row.entryId, row.digest]))
    const plan = await loadPlan(campaignId)
    const seen = new Map(scenes.map((scene) => [scene.id, scene.digest]))
    const loose = placelessScenes(plan, new Set(places.map((place) => place.id)))
    const paged = new Set((await atlasPages().find({ campaignId }, { projection: { _id: 1 } }).toArray()).map((row) => row._id))
    const pages = places.length ? (await loadMapPages(campaignId)).filter((page) => !paged.has(pageId(campaignId, page))) : []
    return { places, fresh: places.filter((place) => known.get(place.id) !== place.digest), scenes: places.length ? loose.filter((scene) => seen.get(scene.id) !== scene.digest) : [], loose, pages }
}

/** Tamanho previsto dos pedidos de texto, com as mesmas instruções e textos que iriam para a IA. */
export function textRequests(own: string, { places, fresh, scenes, pages }: Awaited<ReturnType<typeof pendingReading>>) {
    const book = bookOf(places)
    const size = (...texts: string[]) => Math.ceil(texts.join("").length / CHARS_PER_TOKEN)
    const batches = chunk(fresh, L.places)
    const groups = chunk(scenes, L.scenes)
    return [
        ...Array.from({ length: Math.max(batches.length, groups.length) }, (_, i) => {
            const batch = (batches[i] ?? []).map((place) => ({ ...place, code: "L00" }))
            const group = (groups[i] ?? []).map((scene) => ({ ...scene, code: "C00" }))
            return { input: size(placesInstructions(own), placesPrompt(book, batch, group)), output: batch.length * 180 + group.length * 40 }
        }),
        ...chunk(pages, L.pages).map((batch) => ({ input: size(mapsInstructions(own), mapsPrompt(book.map((row) => ({ ...row, pages: "" })), batch.map((page) => ({ ...page, code: "P00" })))), output: batch.length * 50 })),
    ]
}

export async function readPlaces(job: AssemblyJob) {
    const { _id: campaignId } = job.doc
    const { places, fresh, scenes, loose } = await pendingReading(campaignId, job.doc.scenes)
    const book = bookOf(places)
    const codes = new Map(book.map((row) => [row.code, row.id]))
    const isFresh = new Set(fresh.map((place) => place.id))
    const batches = chunk(book.filter((row) => isFresh.has(row.id)), L.places)
    // O código é o da posição no roteiro: na retomada, o pedido que já foi pago continua igual.
    const place = new Map(loose.map((scene, i) => [scene.id, `C${i + 1}`]))
    const groups = chunk(scenes.map((scene) => ({ ...scene, code: place.get(scene.id)! })), L.scenes)
    const total = Math.max(batches.length, groups.length)
    const alive = new Set(loose.map((scene) => scene.id))
    for (let i = 0; i < total; i++) {
        await progress(job, "places", i, total)
        const batch = (batches[i] ?? []).map(({ code, place }) => ({ ...place, code }))
        const group = groups[i] ?? []
        const answer = await ask(job, "places", placesAnswerSchema, { instructions: placesInstructions(job.settings.structurer.instructions), prompt: placesPrompt(book, batch, group) })
        const read = new Map(answer.places.map((row) => [row.code, row]))
        const before = new Map((await placements().find({ campaignId, entryId: { $in: batch.map((place) => place.id) } }).toArray()).map((row) => [row.entryId, row]))
        // Um código que não existe é descartado.
        const claimsOf = (code: string) => (read.get(code)?.links ?? []).flatMap(({ to, type, quote }) => (codes.has(to) && to !== code ? [{ to: codes.get(to)!, type, quote }] : []))
        const rows = batch.map((place) => {
            const row = before.get(place.id) ?? blankPlacement(campaignId, place.id)
            const own = read.get(place.code)
            const number = own?.number && `${place.title} ${place.text}`.toLowerCase().includes(own.number.toLowerCase()) ? own.number : ""
            return { id: row._id, set: { digest: place.digest, claims: [...claimsOf(place.code), ...row.claims.filter((claim) => claim.map)], level: own?.level ?? row.level, number, updatedAt: Date.now() }, blank: row }
        })
        if (rows.length)
            await placements().bulkWrite(
                rows.map(({ id, set, blank }) => {
                    const { _id, digest: _d, claims: _c, level: _l, number: _n, updatedAt: _u, ...rest } = blank
                    return { updateOne: { filter: { _id: id }, update: { $set: set, $setOnInsert: rest }, upsert: true } }
                }),
            )
        const found = new Map(answer.scenes.map((row) => [row.code, row]))
        const next = group.map(({ code, id, digest, title, text }) => {
            const row = found.get(code)
            const entryId = row?.place && foundIn(`${title} ${text}`, row.quote) ? (codes.get(row.place) ?? null) : null
            return { id, digest, entryId }
        })
        job.doc.scenes = [...job.doc.scenes.filter((scene) => alive.has(scene.id) && !next.some((row) => row.id === scene.id)), ...next]
        await commit(job, { scenes: job.doc.scenes })
    }
}

/** De que lugar é cada mapa dos materiais. Um lugar fica com a primeira página dele; as outras esperam o mestre. */
export async function sortPages(job: AssemblyJob) {
    const { _id: campaignId } = job.doc
    const { places, pages } = await pendingReading(campaignId, job.doc.scenes)
    if (!pages.length) return
    const book = bookOf(places).map((row) => ({ ...row, pages: row.place.pages.length ? `páginas ${[...new Set(row.place.pages.map((ref) => ref.page))].slice(0, 6).join(", ")}` : "" }))
    const codes = new Map(book.map((row) => [row.code, row.id]))
    const taken = new Set((await atlasPages().find({ campaignId, entryId: { $ne: null }, state: { $nin: ["none", "dismissed"] } }, { projection: { entryId: 1 } }).toArray()).map((row) => row.entryId))
    const batches = chunk(pages.map((page, i) => ({ ...page, code: `P${i + 1}` })), L.pages)
    for (const [i, batch] of batches.entries()) {
        await progress(job, "maps", i, batches.length)
        const answer = await ask(job, "maps", pagesAnswerSchema, { instructions: mapsInstructions(job.settings.structurer.instructions), prompt: mapsPrompt(book, batch) })
        const read = new Map(answer.pages.map((row) => [row.code, row]))
        const docs = batch.map((page): AtlasPageDoc => {
            const row = read.get(page.code)
            const entryId = codes.get(row?.place ?? "") ?? null
            const mine = !!entryId && !!row?.sure && !taken.has(entryId)
            if (mine) taken.add(entryId)
            const name = !entryId && row?.sure ? row.name : ""
            return { _id: pageId(campaignId, page), campaignId, materialId: page.materialId, version: page.version, page: page.page, title: page.title, label: page.label, state: mine || name ? "queued" : "doubt", entryId: mine ? entryId : null, options: entryId && !mine ? [entryId] : [], name, level: row?.level ?? null, attempts: 0, updatedAt: Date.now() }
        })
        await atlasPages().bulkWrite(docs.map(({ _id, ...doc }) => ({ updateOne: { filter: { _id }, update: { $setOnInsert: doc }, upsert: true } })))
    }
}

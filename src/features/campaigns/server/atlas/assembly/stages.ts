import { foundIn } from "../../../atlas/assembly"
import { ASSEMBLY_LIMITS as L, pagesAnswerSchema, placesAnswerSchema } from "../../../atlas/assembly-schema"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { AtlasNodes } from "../../../models/atlas"
import { atlasPages, blankPlacement, pageId, placements, type AtlasPageDoc } from "../../../models/atlas-assembly"
import { sha256 } from "../../materials/job"
import { CHARS_PER_TOKEN } from "../../structure/costs"
import { ask, guarded, mayPay, progress, settle, type AssemblyJob } from "./job"
import { loadMapPages, loadPlaces, loadPlan, placelessScenes, type PlaceText } from "./context"
import { mapsInstructions, mapsList, mapsPage, mapsPrompt, placesInstructions, placesPrompt } from "./prompts"

/** Os pedidos de texto da montagem (DND-155). Só vai para a IA o que é novo ou mudou desde a última leitura. */

const bookOf = (places: readonly PlaceText[]) => places.map((place, i) => ({ code: `L${i + 1}`, id: place.id, title: place.title, place }))
const chunk = <T>(list: readonly T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

const digestOf = (places: readonly PlaceText[]) => sha256(JSON.stringify(places.map(({ id, names }) => [id, names])))

/** Um item lido por este agente, com esta lista de lugares e este conteúdo (`digest`), como o mestre o confirmou. */
export const textKey = ({ structurer: { instructions, provider, model } }: CampaignStructurerSettings, book: string, { item, digest }: { item: string; digest: string }) => sha256("text", "\0", JSON.stringify([instructions, provider, model, book, item, digest]))
const placeItem = ({ id, digest }: { id: string; digest: string }) => `place:${id}:${digest}`
const sceneItem = ({ id, digest }: { id: string; digest: string }) => `scene:${id}:${digest}`

/** Páginas que já sabem de que lugar são e só esperavam ele entrar no atlas, sem mapa e só do mestre. */
async function awaited(campaignId: string, rows: readonly Pick<AtlasPageDoc, "_id" | "state" | "entryId" | "confirmed">[]) {
    const waiting = rows.filter((row) => row.state === "doubt" && row.entryId)
    if (!waiting.length) return []
    const entries = waiting.map((row) => row.entryId!)
    const nodes = await AtlasNodes.find({ campaignId, entryId: { $in: entries }, mapId: null, "visibility.mode": "master" }).select("entryId").lean()
    const own = new Set((await placements().find({ campaignId, entryId: { $in: entries }, "by.map": true }, { projection: { entryId: 1 } }).toArray()).map((row) => row.entryId))
    const ready = new Set(nodes.map((node) => node.entryId))
    return waiting.filter((row) => ready.has(row.entryId!) && (row.confirmed || !own.has(row.entryId!)))
}

/** O que ainda falta ler, para o trabalho e para a estimativa. */
export async function pendingReading(campaignId: string, scenes: readonly { id: string; digest: string }[]) {
    const places = await loadPlaces(campaignId)
    const known = new Map((await placements().find({ campaignId }, { projection: { entryId: 1, digest: 1 } }).toArray()).map((row) => [row.entryId, row.digest]))
    const plan = await loadPlan(campaignId)
    const seen = new Map(scenes.map((scene) => [scene.id, scene.digest]))
    const loose = placelessScenes(plan, new Set(places.map((place) => place.id)))
    const rows = await atlasPages().find({ campaignId }, { projection: { state: 1, entryId: 1, confirmed: 1, book: 1, "reading.area": 1 } }).toArray()
    const sorted = new Map(rows.map((row) => [row._id, row]))
    const book = digestOf(places)
    // Uma página sem lugar é vista de novo quando os locais mudam. A dispensada e a que o mestre decidiu, não.
    const open = (id: string) => {
        const row = sorted.get(id)
        return !row || (row.state === "doubt" && !row.entryId && !row.confirmed && row.book !== book)
    }
    const list = mapsList(bookOf(places))
    // O código é o da posição entre todas as páginas: na retomada, o pedido que já foi pago continua igual. O envio é marcado pela página (`item`), e a confirmação vale para o que ela leva (`digest`).
    const pages = places.length
        ? (await loadMapPages(campaignId))
              .map((page, i) => {
                  const content = mapsPage(page)
                  return { ...page, code: `P${i + 1}`, content, item: `page:${pageId(campaignId, page)}`, digest: sha256(list, "\0", content) }
              })
              .filter((page) => open(pageId(campaignId, page)))
        : []
    const back = await awaited(campaignId, rows)
    /** Mapas que ainda não têm leitura: só eles custam uma chamada de imagem. */
    const unread = [...pages.map((page) => pageId(campaignId, page)), ...back.map((row) => row._id)].filter((id) => !sorted.get(id)?.reading)
    return { book, list, back: back.map((row) => row._id), unread, known: new Set(sorted.keys()), places, fresh: places.filter((place) => known.get(place.id) !== place.digest).map((place) => ({ ...place, item: placeItem(place) })), scenes: places.length ? loose.filter((scene) => seen.get(scene.id) !== scene.digest).map((scene) => ({ ...scene, item: sceneItem(scene) })) : [], loose, pages }
}

/** Tamanho previsto dos pedidos de texto, com as mesmas instruções e textos que iriam para a IA. */
export function textRequests(own: string, { places, list, fresh, scenes, pages }: Awaited<ReturnType<typeof pendingReading>>) {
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
        ...chunk(pages, L.pages).map((batch) => ({ input: size(mapsInstructions(own), mapsPrompt(list, batch)), output: batch.length * 50 })),
    ]
}

/** O que está pendente e autorizado. O resto (editado ou criado depois da confirmação) não é enviado: a tela pede outra. */
async function payable(job: AssemblyJob) {
    const pending = await pendingReading(job.doc._id, job.doc.scenes)
    const may = (row: { item: string; digest: string }) => mayPay(job, textKey(job.settings, pending.book, row))
    const [fresh, scenes, pages] = [pending.fresh.filter(may), pending.scenes.filter(may), pending.pages.filter(may)]
    job.doc.left = { ...job.doc.left, texts: pending.fresh.length + pending.scenes.length + pending.pages.length - fresh.length - scenes.length - pages.length }
    return { ...pending, fresh, scenes, pages }
}

export async function readPlaces(job: AssemblyJob) {
    const { _id: campaignId } = job.doc
    const { places, fresh, scenes, loose } = await payable(job)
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
        const items = [...batch.map(placeItem), ...group.map(sceneItem)]
        const answer = await ask(job, "places", placesAnswerSchema, { instructions: placesInstructions(job.settings.structurer.instructions), prompt: placesPrompt(book, batch, group) }, items)
        const read = new Map(answer.places.map((row) => [row.code, row]))
        const before = new Map((await placements().find({ campaignId, entryId: { $in: batch.map((place) => place.id) } }).toArray()).map((row) => [row.entryId, row]))
        // Um código que não existe é descartado.
        const claimsOf = (code: string) => (read.get(code)?.links ?? []).flatMap(({ to, type, quote }) => (codes.has(to) && to !== code ? [{ to: codes.get(to)!, type, quote }] : []))
        const rows = batch.map((place) => {
            const row = before.get(place.id) ?? blankPlacement(campaignId, place.id)
            const own = read.get(place.code)
            const number = own?.number && `${place.title} ${place.text}`.toLowerCase().includes(own.number.toLowerCase()) ? own.number : ""
            return { id: row._id, set: { digest: place.digest, claims: [...claimsOf(place.code), ...row.claims.filter((claim) => claim.map)], level: own?.level ?? row.level, number, top: own?.top ?? "", updatedAt: Date.now() }, blank: row }
        })
        const found = new Map(answer.scenes.map((row) => [row.code, row]))
        const next = group.map(({ code, id, digest, title, text }) => {
            const row = found.get(code)
            const entryId = row?.place && foundIn(`${title} ${text}`, row.quote) ? (codes.get(row.place) ?? null) : null
            return { id, digest, entryId }
        })
        job.doc.scenes = [...job.doc.scenes.filter((scene) => alive.has(scene.id) && !next.some((row) => row.id === scene.id)), ...next]
        // Lugares e cenas do pedido entram juntos: uma queda no meio não deixa metade dele para outro lote.
        await settle(
            job,
            items,
            async (session) => {
                if (!rows.length) return
                await placements().bulkWrite(
                    rows.map(({ id, set, blank }) => {
                        const { _id, digest: _d, claims: _c, level: _l, number: _n, top: _t, updatedAt: _u, ...rest } = blank
                        return { updateOne: { filter: { _id: id }, update: { $set: set, $setOnInsert: rest }, upsert: true } }
                    }),
                    { session },
                )
            },
            { scenes: job.doc.scenes },
        )
    }
}

/** De que lugar é cada mapa dos materiais. Um lugar fica com a primeira página dele; as outras esperam o mestre. */
export async function sortPages(job: AssemblyJob) {
    const { _id: campaignId } = job.doc
    const { places, list, pages, back, book: digest, known, unread } = await payable(job)
    const read = (id: string) => known.has(id) && !unread.includes(id)
    if (back.length)
        await guarded(job, (session) => atlasPages().bulkWrite(back.map((_id) => ({ updateOne: { filter: { _id, state: "doubt" }, update: { $set: { state: read(_id) ? ("read" as const) : ("queued" as const), attempts: 0, updatedAt: Date.now() } } } })), { session }))
    if (!pages.length) return
    const codes = new Map(bookOf(places).map((row) => [row.code, row.id]))
    const taken = new Set((await atlasPages().find({ campaignId, entryId: { $ne: null }, state: { $nin: ["none", "dismissed"] } }, { projection: { entryId: 1 } }).toArray()).map((row) => row.entryId))
    const batches = chunk(pages, L.pages)
    for (const [i, batch] of batches.entries()) {
        await progress(job, "maps", i, batches.length)
        const items = batch.map((page) => page.item)
        const answer = await ask(job, "maps", pagesAnswerSchema, { instructions: mapsInstructions(job.settings.structurer.instructions), prompt: mapsPrompt(list, batch) }, items)
        const found = new Map(answer.pages.map((row) => [row.code, row]))
        const docs = batch.map((page): AtlasPageDoc => {
            const row = found.get(page.code)
            const entryId = codes.get(row?.place ?? "") ?? null
            const mine = !!entryId && !!row?.sure && !taken.has(entryId)
            if (mine) taken.add(entryId)
            const name = !entryId && row?.sure ? row.name : ""
            const _id = pageId(campaignId, page)
            // A leitura que a página já tem continua valendo.
            return { _id, campaignId, materialId: page.materialId, version: page.version, page: page.page, title: page.title, label: page.label, state: mine || name ? (read(_id) ? "read" : "queued") : "doubt", entryId: mine ? entryId : null, options: entryId && !mine ? [entryId] : [], name, level: row?.level ?? null, book: digest, attempts: 0, updatedAt: Date.now() }
        })
        // O que o mestre decidiu durante o pedido continua como ele deixou.
        await settle(job, items, (session) => atlasPages().bulkWrite(docs.map(({ _id, ...doc }) => ({ updateOne: known.has(_id) ? { filter: { _id, state: "doubt" as const, entryId: null }, update: { $set: doc } } : { filter: { _id }, update: { $setOnInsert: doc }, upsert: true } })), { session }))
    }
}

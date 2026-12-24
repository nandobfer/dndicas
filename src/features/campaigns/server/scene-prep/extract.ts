import { createWriteStream } from "node:fs"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import mongoose, { type ClientSession } from "mongoose"
import sharp, { type OverlayOptions, type Sharp } from "sharp"
import { DomainError } from "@/lib/api/route"
import { getFileObject, storageErrorInfo } from "@/lib/storage/s3"
import { MATERIAL_LIMITS } from "../../materials/constants"
import type { Dimensions, Grid } from "../../maps/schema"
import { initialGrid } from "../../maps/schema"
import { versions, type VersionDoc } from "../../models/materials"
import { Maps, MapAssets, MapVersions, type ImageOrigin } from "../../models/maps"
import { Assets } from "../../models/media"
import { PLACE_LIMITS as L, type PlaceFailure } from "../../scene-prep/constants"
import { pixels, turned, unturned, within } from "../../scene-prep/edit"
import type { Cover, ImageEdit, PlaceSource } from "../../scene-prep/schema"
import { requireCampaignOwner } from "../access"
import { discardAsset, stageAsset } from "../map-assets"
import { snapshot } from "../maps"
import { downloadVersion } from "../materials/files"
import { LISTED, resolveMaterial } from "../materials/queries"
import { createReader } from "../materials/readers/reader-pool"
import { ReaderError } from "../materials/readers/types"
import { actor } from "../media/access"
import { cleanFiles, store } from "../media/files"

/** Falha de uma parte da preparação, com motivo fixo. `final`: tentar de novo sozinho não muda nada. */
export class PlaceError extends Error {
    constructor(
        readonly code: PlaceFailure,
        readonly final = true,
    ) {
        super(code)
        this.name = "PlaceError"
    }
}
export function placeFailure(error: unknown): { code: PlaceFailure; final: boolean } {
    if (error instanceof PlaceError) return error
    if (error instanceof ReaderError) return error.code === "storage" ? { code: "storage", final: false } : error.code === "too-large" ? { code: "too-large", final: true } : { code: "unreadable", final: error.code !== "reader" && error.code !== "timeout" }
    if (error instanceof DomainError) return error.status === 413 ? { code: "too-large", final: true } : error.status === 404 ? { code: "missing", final: true } : error.status === 403 || error.code === "ARCHIVED" ? { code: "access", final: true } : { code: "storage", final: false }
    return { code: "internal", final: false }
}


/** Arquivo original já no disco. `pdf`: a página é desenhada só na área pedida. */
export interface OpenSource {
    file: string
    page: number | null
    name: string
    /** Mapa em vídeo: só a imagem estática passa por aqui. */
    video: boolean
}

export async function materialVersion(campaignId: string, { id, version, page }: Extract<PlaceSource, { source: "material" }>): Promise<{ doc: VersionDoc; title: string }> {
    const { material, version: number } = await resolveMaterial({ campaignId }, id, version)
    const doc = await versions().findOne({ material: material._id, version: number!, campaignId, ...LISTED })
    if (!doc || (doc.kind !== "pdf" && doc.kind !== "image") || page > Math.max(1, doc.total)) throw new PlaceError("missing")
    return { doc, title: material.title }
}

async function download(key: string, file: string, signal?: AbortSignal) {
    try {
        const { body } = await getFileObject(key, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000) })
        if (!body) throw new PlaceError("storage", false)
        await pipeline(Readable.fromWeb(body as unknown as WebStream<Uint8Array>), createWriteStream(file, { mode: 0o600 }))
    } catch (error) {
        if (error instanceof PlaceError) throw error
        throw storageErrorInfo(error).kind === "not_found" ? new PlaceError("missing") : new PlaceError("storage", false)
    }
}

/** Confere que a origem é desta campanha e ainda existe, e baixa o arquivo original. */
export async function openSource(campaignId: string, source: PlaceSource, dir: string, signal?: AbortSignal): Promise<OpenSource> {
    const file = `${dir}/original`
    if (source.source === "material") {
        const { doc, title } = await materialVersion(campaignId, source)
        return { file: await downloadVersion(doc, dir, signal), page: doc.kind === "pdf" ? source.page : null, name: title, video: false }
    }
    if (source.source === "map") {
        const map = await Maps.findOne({ campaignId, _id: source.id }).lean()
        if (!map) throw new PlaceError("missing")
        const { asset } = await snapshot(campaignId, source.id, source.versionId)
        await download(asset.storageKey, file, signal)
        return { file, page: null, name: map.name, video: !!asset.video }
    }
    const asset = await Assets.findOne({ campaignId, _id: source.id, status: "ready", mime: { $in: ["image/png", "image/jpeg", "image/webp"] } }).lean()
    if (!asset) throw new PlaceError("missing")
    await download(asset.key, file, signal)
    return { file, page: null, name: asset.name, video: false }
}

export interface Drawn extends Dimensions {
    data: Buffer
    mime: string
}
interface DrawOptions {
    /** Maior lado do resultado. Sem ele, a resolução do arquivo, dentro dos limites do mapa. */
    side?: number
    format?: "webp" | "jpeg"
    signal?: AbortSignal
}

/** A origem recortada, girada e coberta. Um PDF é desenhado só na área pedida, uma página por vez, no leitor isolado. */
export async function drawSource({ file, page }: Pick<OpenSource, "file" | "page">, edit: ImageEdit, { side, format = "webp", signal }: DrawOptions = {}): Promise<Drawn> {
    const area = unturned(edit.area, edit.rotation)
    let base: Sharp
    let size: Dimensions
    if (page !== null) {
        const reader = createReader(signal)
        try {
            await reader.run({ type: "open", file, kind: "pdf" })
            const png = await reader.run({ type: "render", page, area, side: side ?? L.render })
            base = sharp(png)
            size = await base.metadata()
        } finally {
            await reader.close()
        }
    } else
        try {
            const image = sharp(file, { limitInputPixels: MATERIAL_LIMITS.imagePixels, failOn: "error" })
            const box = pixels(area, (await image.metadata()).autoOrient)
            base = image.autoOrient().extract(box)
            size = { width: box.width, height: box.height }
        } catch (error) {
            throw new PlaceError(/pixel limit/i.test((error as Error)?.message ?? "") ? "too-large" : "unreadable")
        }
    const natural = turned(size, edit.rotation)
    const scale = Math.min(1, (side ?? L.side) / Math.max(natural.width, natural.height), Math.sqrt(L.pixels / (natural.width * natural.height)))
    const width = Math.max(1, Math.floor(natural.width * scale)),
        height = Math.max(1, Math.floor(natural.height * scale))
    try {
        // O giro e a cobertura vêm depois do recorte: em pixels já prontos, a ordem não depende da biblioteca de imagens.
        const { data, info } = await base.flatten({ background: "#fff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        let image = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels }, limitInputPixels: MATERIAL_LIMITS.imagePixels })
        if (edit.rotation) image = image.rotate(edit.rotation)
        if (scale < 1) {
            const turnedPixels = await image.raw().toBuffer({ resolveWithObject: true })
            image = sharp(turnedPixels.data, { raw: turnedPixels.info }).resize(width, height, { fit: "fill" })
        }
        const covers = edit.covers.flatMap(({ area, mode }) => {
            const inside = within(area, edit.area)
            return inside ? [{ area: inside, mode }] : []
        })
        if (covers.length) image = await covered(image, covers)
        const out = await (format === "jpeg" ? image.jpeg({ quality: 88 }) : image.webp({ quality: 92 })).toBuffer({ resolveWithObject: true })
        return { data: out.data, mime: `image/${format}`, width: out.info.width, height: out.info.height }
    } catch (error) {
        throw error instanceof PlaceError ? error : new PlaceError("unreadable")
    }
}

/** Cobre cada área com a cor em volta dela, ou a borra até não dar para ler. O que estava embaixo não fica no arquivo. */
async function covered(image: Sharp, covers: readonly Cover[]) {
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
    const { width, height, channels } = info
    const raw = { raw: { width, height, channels } }
    const patches: OverlayOptions[] = []
    for (const { area, mode } of covers) {
        const box = pixels(area, { width, height })
        if (mode === "blur") {
            // Reduzida a poucos pontos antes de ampliar: não é um filtro que alguém desfaça.
            const small = await sharp(data, raw).extract(box).resize(Math.min(4, box.width), Math.min(4, box.height), { fit: "fill" }).toFormat("png").toBuffer()
            patches.push({ input: await sharp(small).resize(box.width, box.height, { fit: "fill", kernel: "cubic" }).png().toBuffer(), left: box.left, top: box.top })
            continue
        }
        const [r, g, b] = around(data, { width, height, channels }, box)
        patches.push({ input: { create: { width: box.width, height: box.height, channels: 3, background: { r, g, b } } }, left: box.left, top: box.top })
    }
    return sharp(await sharp(data, raw).composite(patches).removeAlpha().raw().toBuffer(), { raw: { width, height, channels: 3 } })
}

/** Cor do meio, canal a canal, na faixa em volta da área. Numa área do tamanho da imagem, a da própria área. */
function around(data: Buffer, { width, height, channels }: Dimensions & { channels: number }, box: ReturnType<typeof pixels>): [number, number, number] {
    const ring = Math.max(2, Math.round(Math.min(box.width, box.height) * 0.15))
    const [x0, y0] = [Math.max(0, box.left - ring), Math.max(0, box.top - ring)]
    const [x1, y1] = [Math.min(width, box.left + box.width + ring), Math.min(height, box.top + box.height + ring)]
    const inside = (x: number, y: number) => x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height
    const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)))
    const outer: number[][] = [[], [], []],
        inner: number[][] = [[], [], []]
    for (let y = y0; y < y1; y += step)
        for (let x = x0; x < x1; x += step) {
            const list = inside(x, y) ? inner : outer
            for (let c = 0; c < 3; c++) list[c]!.push(data[(y * width + x) * channels + Math.min(c, channels - 1)]!)
        }
    const from = outer[0]!.length ? outer : inner
    return from.map((values) => values.sort((a, b) => a - b)[values.length >> 1] ?? 128) as [number, number, number]
}

const upload = ({ data, mime }: Drawn) => new Request("https://local.invalid", { method: "POST", body: new Uint8Array(data), headers: { "Content-Type": mime } })

interface MapInput {
    campaignId: string
    userId: string
    operation: string
    /** O que criou a versão, no histórico do mapa. */
    command?: string
    drawn: Drawn
    name: string
    origin: ImageOrigin
    /** Ganha uma versão nova; sem ele, nasce outro mapa. */
    mapId: string | null
    /** Versão com as mesmas medidas: a grade e a calibração dela continuam valendo. */
    lineage: string | null
    /** Nasce como "Só mestre" quando a imagem de origem já era. */
    secret?: boolean
    /** Grade sugerida, em pixels. Só vale num mapa sem calibração, e continua sem ela. */
    guess?: Pick<Grid, "size" | "x" | "y"> | null
    /** Grava, na mesma transação, o que depende desta versão. Se falhar, o mapa continua com a imagem de antes. */
    conclude?: (map: StoredMap, session?: ClientSession) => Promise<void>
}
type StoredMap = { mapId: string; versionId: string }
/** Guarda a imagem como mapa, uma vez por operação: a retomada devolve a versão que já existe. O arquivo é só desta tentativa. */
export async function storeMap({ campaignId, userId, operation, command = "scene-prep", drawn, name, origin, mapId, lineage, secret, guess, conclude }: MapInput): Promise<StoredMap & { created: boolean }> {
    const known = await MapVersions.findOne({ campaignId, operation }).lean()
    if (known) {
        const stored = { mapId: known.mapId, versionId: String(known._id) }
        await conclude?.(stored)
        return { ...stored, created: false }
    }
    const staged = await stageAsset(upload(drawn), campaignId, userId, operation, { ...origin, ...(lineage ? { kept: lineage } : {}) })
    try {
        return await mongoose.connection.transaction(async (session) => {
            const campaign = await requireCampaignOwner(campaignId, userId, session)
            const again = await MapVersions.findOne({ campaignId, operation }).session(session).lean()
            if (again) {
                const stored = { mapId: again.mapId, versionId: String(again._id) }
                await conclude?.(stored, session)
                return { ...stored, created: false }
            }
            // Disputa a mesma escrita das outras mudanças de mapa e do arquivamento.
            campaign.revision++
            await campaign.save({ session })
            const found = mapId ? await Maps.findOne({ campaignId, _id: mapId, status: "active" }).session(session) : null
            // O mapa que veio de uma página foi arquivado depois: a imagem nova nasce em outro.
            const map = found ?? (mapId && origin.source.source === "map" ? null : new Maps({ campaignId, operation, createdBy: userId, status: "active", revision: 0, name }))
            if (!map) throw new PlaceError("missing")
            let grid: Grid = guess ? { ...initialGrid, ...guess } : initialGrid
            let calibrated = false
            if (lineage && found) {
                const base = await snapshot(campaignId, String(map._id), lineage, session)
                const now = await snapshot(campaignId, String(map._id), map.currentVersionId, session)
                // Se o mestre recalibrou depois sem trocar a imagem, vale a calibração mais recente.
                const { v, asset } = now.v.assetId === base.v.assetId ? now : base
                if (asset.width !== staged.width || asset.height !== staged.height) throw new PlaceError("internal")
                ;({ grid, calibrated } = v)
            }
            const claimed = await MapAssets.updateOne({ _id: staged._id, campaignId, state: "pending" }, { state: "ready", ...(secret ? { exposure: "master" } : {}) }, { session })
            if (!claimed.modifiedCount) throw new PlaceError("internal", false)
            map.revision++
            map.updatedBy = userId
            const version = await new MapVersions({ operation, command, campaignId, createdBy: userId, mapId: String(map._id), assetId: String(staged._id), version: map.revision, grid, calibrated }).save({ session })
            map.currentVersionId = String(version._id)
            await map.save({ session })
            const stored = { mapId: String(map._id), versionId: map.currentVersionId }
            await conclude?.(stored, session)
            return { ...stored, created: true }
        })
    } finally {
        // Sem efeito se a versão foi gravada: só alcança um arquivo ainda pendente.
        await discardAsset(String(staged._id))
    }
}

/**
 * Envia a ambientação, que só aparece na biblioteca depois de `promoteImage`. Cada tentativa tem registro e arquivos próprios: descartar uma
 * nunca alcança a de outra. Uma operação já concluída devolve a imagem que ficou.
 */
export async function storeImage({ campaignId, userId, operation, drawn, name, origin }: Pick<MapInput, "campaignId" | "userId" | "operation" | "drawn" | "name" | "origin">): Promise<string> {
    const known = await Assets.findOne({ campaignId, status: "ready", "derived.operation": operation }).select("_id").lean()
    if (known) return String(known._id)
    let { data } = drawn
    const image = sharp(data).resize({ width: L.ambienceSide, height: L.ambienceSide, fit: "inside", withoutEnlargement: true })
    if (Math.max(drawn.width, drawn.height) > L.ambienceSide || data.length > L.ambienceBytes) data = await image.webp({ quality: 85 }).toBuffer()
    return store(await actor(campaignId, userId, null, true), upload({ ...drawn, data, mime: "image/webp" }), name, false, undefined, { derived: { ...origin, operation } })
}
/** Põe a ambientação na biblioteca, na mesma transação que conclui o lugar. */
export async function promoteImage(campaignId: string, id: string, secret: boolean, session: ClientSession) {
    const saved = await Assets.updateOne({ campaignId, _id: id, status: "pending" }, { status: "ready", ...(secret ? { exposure: "master" } : {}) }, { session })
    if (!saved.modifiedCount && !(await Assets.exists({ campaignId, _id: id, status: "ready" }).session(session))) throw new PlaceError("internal", false)
}
/** A tentativa acabou sem concluir: a ambientação dela vai para a limpeza. Só com o envio encerrado, e nunca uma imagem já promovida. */
export async function discardImage(campaignId: string, id: string) {
    const { modifiedCount } = await Assets.updateOne({ campaignId, _id: id, status: "pending" }, { status: "cleanup" })
    if (modifiedCount) void cleanFiles(campaignId).catch(() => undefined)
}

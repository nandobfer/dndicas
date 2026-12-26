import { randomUUID } from "node:crypto"
import mongoose, { type mongo } from "mongoose"
import { COPY_LIMITS as L } from "../../adventures/constants"
import { chooseItems, type CopyChoice } from "../../adventures/selection"
import { targetLevel } from "../../adventures/levels"
import { CampaignModel, MemberModel } from "../../models"
import { copyPieces, type CopyDoc, type CopyPieceDoc, type GroupTrail } from "../../models/adventures"
import { instance } from "../materials/uploads"
import type { CopyTextDto } from "../../adventures/types"
import { assemble, countItems, DanglingError, scenePrints, type Assembled } from "./assemble"
import { blocksFor, originalMissing } from "./baseline"
import { dropFiles, dropReading } from "./files"
import { buildGraph, type Graph } from "./graph"
import { alive, commit, CopyError, type CopyJob } from "./job"
import { readSource, type Source } from "./read"
import { createRemap } from "./remap"
import { readPast } from "./past"
import { reviewTexts } from "./review"
import { EMPTY_TARGET, findReused, identities, partialItems, readTarget, reuseCast, reusedItems, type Reused, type ReusedItem } from "./reuse"
import { checkRoom } from "./room"

/** Primeira etapa (DND-146): lê a origem, limpa, troca os ids e separa tudo o que vai entrar. Nada aparece no destino. */

export interface Prepared {
    assembled: Assembled
    used: ReusedItem[]
    choice: CopyChoice
    reused: Reused
    /** Itens do plano que o destino só tinha como lugar de outros e que esta cópia completa. */
    filling: ReadonlySet<string>
    /** Textos que falam do primeiro grupo, só ao jogar novamente (DND-179), e os que o mestre ainda não conferiu como estão. */
    texts: CopyTextDto[]
    pending: CopyTextDto[]
    /** O que o destino guarda para que jogar de novo a partir dele aponte os mesmos textos. */
    group: GroupTrail
}
type Plan = Pick<CopyDoc, "_id" | "sourceId" | "targetId" | "request" | "fileRound" | "absent">
/** Arquivo da origem → a chave que ele já tem no destino. */
type Kept = ReadonlyMap<string, string>

export async function prepareCopy(copy: Plan, source: Source, graph: Graph, kept: Kept = new Map()): Promise<Prepared> {
    const { request, targetId } = copy
    const choice = chooseItems(graph.items, request.selection)
    const known = await identities(source.campaignId)
    const existing = request.target.kind === "existing"
    const reused = new Map(existing ? await findReused(source, targetId, known) : [])
    // As linhas do elenco que ela já tem não são itens da origem com identidade: não contam como reaproveitadas na conclusão.
    const used = reusedItems(source, reused).filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i)
    if (existing) {
        const target = await MemberModel.findOne({ campaignId: targetId, role: "owner" }).select({ _id: 1 }).lean()
        if (!target) throw new CopyError("access")
        for (const [id, twin] of await reuseCast(source, targetId, reused)) reused.set(id, twin)
        reused.set(source.masterId, String(target._id))
    }
    const places = existing ? await partialItems(targetId) : new Set<string>()
    const filling = new Set([...choice.going].filter((id) => !choice.shells.has(id) && places.has(reused.get(id) ?? "")))
    const target = existing ? await readTarget(source, targetId, reused) : EMPTY_TARGET
    const remap = createRemap({ copyId: copy._id, sourceId: source.campaignId, targetId, own: source.own, reused, kept, round: copy.fileRound })
    const level = targetLevel(request.target)
    // A impressão das cenas é a de antes da revisão: tirar um texto não é o mestre mudar o roteiro.
    const prints = scenePrints(graph.content.nodes, blocksFor(source, graph.version))
    // Só jogar novamente pede a revisão. As outras cópias levam os textos como estão, e o destino guarda quais são.
    const { texts, pending, trail, ...reviewed } = reviewTexts(source, graph, choice, { decisions: request.replay ? request.review : [], pasts: await readPast(source) })
    const group: GroupTrail = { names: trail.names, marks: remap.doc(trail.marks.flatMap(({ id, key, reason }) => (reused.has(id) ? [] : [{ key, reason }]))) }
    const absent = new Set(copy.absent?.map((file) => file.key))
    const assembled = assemble({ source: reviewed.source, graph: reviewed.graph, prints, absent, choice, remap, reused, identities: known, partial: await partialItems(source.campaignId), filling, level, target, instance: instance(), now: Date.now() })
    return { assembled, used, choice, reused, filling, group, ...(request.replay ? { texts, pending } : { texts: [], pending: [] }) }
}

export async function readStage(job: CopyJob) {
    const { copy } = job
    const source = await readSource(copy.sourceId)
    if (copy.request.version === "original" && originalMissing(source)) throw new CopyError("internal")
    const graph = buildGraph(source, copy.request.version, new Set(copy.request.current))
    alive(job)
    const kept: Kept = new Map((await filesOf(copy._id)).flatMap((row) => (row.dropped ? [] : [[row.from, row.to]])))
    let prepared: Prepared
    try {
        prepared = await prepareCopy(copy, source, graph, kept)
    } catch (error) {
        // Um id da origem sobrou: melhor não concluir do que ligar as duas campanhas.
        if (error instanceof DanglingError) throw new CopyError("internal")
        throw error
    }
    const { assembled, used, choice, pending, group } = prepared
    if (pending.length) throw new CopyError("review")
    const issue = await checkRoom(copy.targetId, copy.request.target, assembled)
    if (issue) throw new CopyError(issue)

    const cover = await coverOf(copy, kept)
    if (cover) assembled.files.push({ from: cover.from, to: cover.key, kind: "cover", title: "" })
    await savePieces(job, assembled)
    const heavy = assembled.docs.filter((row) => row.collection === "campaign_material_versions").length
    await commit(job, {
        stage: "files",
        progress: { done: 0, total: assembled.files.length + heavy + assembled.docs.length },
        counts: assembled.counts,
        bytes: assembled.bytes,
        lost: assembled.lost,
        unplaced: assembled.unplaced.length,
        group,
        traced: true,
        from: { revision: source.plan?.revision ?? 0, at: Date.now() },
        ...(copy.request.replay ? { replay: shareOf(graph, choice, assembled) } : {}),
        reused: used,
        joined: assembled.joined,
        plan: { content: assembled.plan, pacing: assembled.pacing, houseRules: assembled.houseRules, origins: assembled.planOrigins, fills: assembled.fills, impossible: assembled.impossible },
        cover: cover ? { key: cover.key, url: cover.url } : null,
    })
}

const sum = (counts: Record<string, number>) => Object.values(counts).reduce((total, amount) => total + amount, 0)
/** Quanto da versão escolhida vai, na mesma conta dos dois lados. */
function shareOf(graph: Graph, choice: CopyChoice, { dropped }: Assembled) {
    const taken = sum(countItems(graph, choice, dropped).counts)
    return { taken, left: Math.max(0, sum(countItems(graph, { going: new Set(graph.items.keys()), shells: new Set() }, new Set()).counts) - taken) }
}

/** A capa acompanha a aventura e a campanha nova que nasce dela. */
export async function coverOf({ request, sourceId, targetId, absent }: Omit<Plan, "_id">, kept: Kept = new Map()) {
    if (request.target.kind === "existing") return null
    const row = await CampaignModel.findById(sourceId).select({ coverKey: 1 }).lean()
    if (!row?.coverKey || absent?.some((file) => file.key === row.coverKey)) return null
    const version = kept.get(row.coverKey)?.split("/").at(-1) ?? randomUUID()
    return { from: row.coverKey, key: `campaigns/${targetId}/${version}`, url: `/api/campaigns/${targetId}/cover?v=${version}` }
}

type FilePiece = Extract<CopyPieceDoc, { type: "file" }>
const filesOf = async (copyId: string) => (await copyPieces().find({ copyId, type: "file" }).toArray()).filter((row): row is FilePiece & typeof row => row.type === "file")

/**
 * Refazer a leitura aproveita os arquivos que já foram copiados e apaga os que não servem mais. As páginas e as marcas dos materiais saem todas,
 * enquanto a lista de antes ainda diz quais são: as que continuam são gravadas de novo depois dos arquivos. A lista só muda com a posse: a de
 * quem voltasse atrasado publicaria chaves que já foram apagadas.
 */
async function savePieces(job: CopyJob, { docs, files }: Assembled) {
    const { copy } = job
    const copyId = copy._id
    const held = (run: (session: mongo.ClientSession) => Promise<unknown>) =>
        mongoose.connection.transaction(async (session) => {
            await run(session)
            await commit(job, {}, session)
        })
    const before = await filesOf(copyId)
    const copied = new Map(before.map((row) => [row.to, row]))
    const wanted = new Set(files.map((row) => row.to))
    const useless = before.filter((row) => !wanted.has(row.to)).map((row) => row.to)
    if (useless.length) {
        const fileRound = (copy.fileRound ?? 0) + 1
        await mongoose.connection.transaction(async (session) => {
            await copyPieces().updateMany({ copyId, type: "file", to: { $in: useless } }, { $set: { done: false, dropped: true } as object }, { session })
            await commit(job, { fileRound }, session)
        })
        copy.fileRound = fileRound
        await dropFiles(useless)
    }
    alive(job)
    const read = await copyPieces().find({ copyId, type: "doc", collection: "campaign_material_versions" }, { projection: { type: 1, "doc._id": 1 } }).toArray()
    await dropReading(copy.targetId, read.flatMap((row) => (row.type === "doc" ? [String(row.doc._id)] : [])), (session) => commit(job, {}, session))
    // Os arquivos que continuam ficam na lista: sem ela, uma queda aqui os deixaria soltos no armazenamento.
    await held((session) => copyPieces().deleteMany({ copyId, $or: [{ type: "doc" }, { type: "file", to: { $in: useless } }] }, { session }))
    const pieces: CopyPieceDoc[] = [
        ...files.map((row, order): CopyPieceDoc => ({ _id: `${copyId}:file:${row.to}`, copyId, order, type: "file", ...row, done: copied.get(row.to)?.from === row.from && copied.get(row.to)?.done === true })),
        ...docs.map((row, order): CopyPieceDoc => ({ _id: `${copyId}:${row.collection}:${String(row.doc._id)}`, copyId, order, type: "doc", ...row })),
    ]
    for (let i = 0; i < pieces.length; i += L.batch)
        await held((session) =>
            copyPieces().bulkWrite(
                pieces.slice(i, i + L.batch).map((piece): mongo.AnyBulkWriteOperation<CopyPieceDoc> => ({ replaceOne: { filter: { _id: piece._id }, replacement: piece, upsert: true } })),
                { session },
            ),
        )
}

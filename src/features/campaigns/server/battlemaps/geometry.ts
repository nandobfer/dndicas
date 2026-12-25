import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { CampaignModel } from "../../models"
import { fingerprint } from "../../battlemaps/alignment"
import { setWallKind, span, wallKind, wallsOf } from "../../barriers/geometry"
import { append } from "../../battlemaps/geometry"
import { portals } from "../../battlemaps/reconciliation"
import { intersects } from "../../battlemaps/validation"
import { graph as graphSchema, type Graph } from "../../barriers/schema"
import { validateBarrierGraph } from "../../barriers/graph"
import { Versions } from "../../models/battlemaps"
import { MapAssets, MapVersions } from "../../models/maps"
import AuditLog from "@/features/perfix/server/audit"

/**
 * Geometria aprovada e salva pelo battlemap para uma versão de mapa (DND-117). A versão do mapa guarda só arte e grade;
 * o grafo fica no último salvamento do rascunho que criou (ou detectou) aquela versão com a mesma arte. Uso exclusivo
 * do servidor, em fluxos do mestre: o grafo inclui portas secretas.
 */
export async function savedGeometry(
    campaignId: string,
    owner: string,
    mapVersionId: string,
    session: ClientSession | null = null,
): Promise<Graph | undefined> {
    const version = await MapVersions.findOne({ campaignId, _id: mapVersionId }).select("assetId").session(session).lean()
    if (!version?.assetId) return undefined
    // Versão em que só se cobriu uma área da imagem (DND-136): a geometria aprovada é a da versão de origem.
    const kept = (await MapAssets.findOne({ campaignId, _id: version.assetId }).select("origin.kept").session(session).lean())?.origin?.kept
    if (kept && kept !== mapVersionId) return savedGeometry(campaignId, owner, kept, session)
    const filter = { campaignId, owner, "data.versionId": mapVersionId, "data.lastSaved.asset": version.assetId }
    // Cada edição de qualquer rascunho cria um documento novo que herda `lastSaved`: a ordem dos documentos não diz qual
    // salvamento é o mais recente. Desde o DND-117, `savedAt` marca o Salvar mapa efetivo e é posterior a todo salvamento
    // legado.
    const stamped = await Versions.findOne({ ...filter, "data.savedAt": { $exists: true } })
        .sort({ "data.savedAt": -1, createdAt: -1 })
        .select("data.lastSaved.graph")
        .session(session)
        .lean()
    const saved = stamped?.data?.lastSaved?.graph ?? (await legacySave(campaignId, filter, session))
    if (!saved) return undefined
    const parsed = graphSchema.safeParse(structuredClone(saved))
    if (!parsed.success || !validateBarrierGraph(parsed.data) || !parsed.data.walls.length) return undefined
    // A iluminação ambiente é da cena, não do mapa.
    delete parsed.data.ambient
    return parsed.data
}

/**
 * Rascunhos anteriores ao DND-117 (sem `savedAt`): o salvamento efetivo é a revisão gravada pela operação Salvar mapa.
 * Só `save` e `discard` deixam `data.saved` igual à própria revisão, e um descarte sem efeito num rascunho já salvo
 * grava o mesmo estado de um novo salvamento; o conteúdo também não serve de prova, porque `save` normaliza a aprovação
 * (`approve`). Por isso o comando executado é provado positivamente, do mais recente para o mais antigo:
 * 1. pela auditoria que a rota grava para cada operação (`Battlemap`, `depois.operation`, `depois.action`), qualquer
 *    que tenha sido o corpo do pedido;
 * 2. sem auditoria, pela criação ou alteração de `lastSaved` em relação à revisão anterior: só `save` escreve o campo
 *    (`discard` volta `current` ao `lastSaved` sem tocá-lo), qualquer que tenha sido o corpo;
 * 3. sem auditoria e com `lastSaved` inalterado (caso ambíguo), pela assinatura da operação (`route.ts`:
 *    `[id, cmd, If-Match, X-Access-Version, corpo]`) com os corpos que os clientes do app enviam (`{}`, ou `null`).
 * Sem nenhuma prova, a revisão não conta: nunca se presume um salvamento.
 */
async function legacySave(campaignId: string, filter: Record<string, unknown>, session: ClientSession | null) {
    type Row = { id: string; revision: number; operation: string; signature: string; data: { lastSaved?: { graph?: unknown } } }
    const rows = await Versions.find({ ...filter, $expr: { $eq: ["$data.saved", "$revision"] } })
        .sort({ createdAt: -1, revision: -1 })
        .select("id revision operation signature data.lastSaved")
        .session(session)
        .lean<Row[]>()
    if (!rows.length) return undefined
    const campaign = await CampaignModel.findById(campaignId).select("accessVersion").session(session).lean()
    const versions = Array.from({ length: Math.max(1, campaign?.accessVersion ?? 1) + 1 }, (_, n) => n)
    const signed = (row: Row, cmd: string) =>
        versions.some((v) =>
            [{}, null].some(
                (body) => createHash("sha256").update(JSON.stringify([row.id, cmd, row.revision - 1, v, body])).digest("hex") === row.signature,
            ),
        )
    const audits = await AuditLog.find({
        collectionName: "Battlemap",
        documentId: { $in: [...new Set(rows.map((r) => r.id))] },
        "details.depois.campaignId": campaignId,
        "details.depois.operation": { $in: rows.map((r) => r.operation) },
    })
        .select("documentId details.depois.operation details.depois.action")
        .lean<{ documentId: string; details?: { depois?: { operation?: string; action?: string } } }[]>()
    const action = new Map(audits.map((a) => [`${a.documentId}:${a.details?.depois?.operation}`, a.details?.depois?.action]))
    const unaudited = rows.filter((r) => !action.has(`${r.id}:${r.operation}`))
    const prior = unaudited.length
        ? await Versions.find({ campaignId, $or: unaudited.map((r) => ({ id: r.id, revision: r.revision - 1 })) })
              .select("id revision data.lastSaved")
              .session(session)
              .lean<{ id: string; revision: number; data: { lastSaved?: unknown } }[]>()
        : []
    const before = new Map(prior.map((p) => [`${p.id}:${p.revision}`, JSON.stringify(p.data.lastSaved ?? null)]))
    const wrote = (row: Row) => {
        const prev = before.get(`${row.id}:${row.revision - 1}`)
        return prev !== undefined && prev !== JSON.stringify(row.data.lastSaved ?? null)
    }
    for (const row of rows) {
        const audited = action.get(`${row.id}:${row.operation}`)
        if (audited !== undefined ? audited === "save" : wrote(row) || signed(row, "save")) return row.data.lastSaved?.graph
    }
    return undefined
}

/**
 * Beirada de vazio e parede no mesmo lugar são diferentes. Entre comum e invisível, não: o tipo que a cena usa vale sobre o do battlemap,
 * ou a oferta das paredes dele nunca sairia da tela depois de uma revisão (DND-162).
 */
const edges = (g: Graph) => new Set(g.walls.filter((w) => w.void).map((w) => w.id))
const wallKeys = (g: Graph) => {
    const voids = edges(g)
    return [...wallsOf(g)].map(([id, s]) => `${fingerprint(s)}|${voids.has(id)}`)
}
const doorKeys = (g: Graph) => new Set(portals(g).map(fingerprint))

/** A geometria salva tem parede, beirada de vazio ou vão de porta ainda ausente do grafo da cena. */
export function missingFrom(current: Graph, saved: Graph) {
    const present = new Set(wallKeys(current)),
        doors = doorKeys(current)
    return (
        wallKeys(saved).some((key) => !present.has(key)) || portals(saved).some((o) => !doors.has(fingerprint(o)))
    )
}

/**
 * Mescla a geometria salva no grafo da cena sem apagar ajustes. Paredes equivalentes conservam IDs e o estado das portas
 * já existentes; vãos ausentes entram na parede equivalente da cena com o estado aprovado. Parede nova que cruza uma da
 * cena, vão que se sobrepõe a uma porta diferente da cena e parede no lugar de uma beirada de vazio (ou o contrário) são conflitos
 * e pedem revisão no battlemap. Entre parede comum e invisível, fica o tipo da cena.
 */
export function mergeSaved(before: Graph, saved: Graph) {
    const result = structuredClone(before),
        existing = wallsOf(before),
        prior = new Map([...existing].map(([id, s]) => [fingerprint(s), id])),
        [own, voids] = [edges(before), edges(saved)],
        kinds = new Map(saved.walls.map((w) => [w.id, wallKind(w)]))
    let conflicts = 0
    for (const [id, s] of wallsOf(saved)) {
        const doors = saved.doors.filter((o) => o.wall === id)
        const old = prior.get(fingerprint(s))
        if (!old) {
            if ([...existing.values()].some((t) => intersects(s, t))) conflicts++
            append(
                result,
                s,
                doors.map((o) => [o.start, o.end]),
            )
            setWallKind(result.walls.at(-1)!, kinds.get(id)!)
            doors.forEach(({ locked, open, secret }, n) =>
                Object.assign(result.doors[result.doors.length - doors.length + n], { locked, open, secret }),
            )
            continue
        }
        if (own.has(old) !== voids.has(id)) conflicts++
        const line = existing.get(old)!,
            // A parede da cena pode ter sido traçada no sentido oposto: os percentuais do vão se invertem.
            flipped = Math.round(line.a.x) !== Math.round(s.a.x) || Math.round(line.a.y) !== Math.round(s.a.y)
        for (const o of doors) {
            const start = flipped ? 1 - o.end : o.start,
                end = flipped ? 1 - o.start : o.end
            const twin = result.doors.filter((p) => p.wall === old)
            if (twin.some((p) => fingerprint(span(line, p)) === fingerprint(span(s, o)))) continue
            if (twin.some((p) => p.start < end && start < p.end)) {
                conflicts++
                continue
            }
            result.doors.push({ ...o, id: crypto.randomUUID(), wall: old, start, end, revision: 0 })
        }
    }
    return { graph: result, conflicts }
}

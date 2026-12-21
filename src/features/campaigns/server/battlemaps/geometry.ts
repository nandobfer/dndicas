import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { CampaignModel } from "../../models"
import { fingerprint } from "../../battlemaps/alignment"
import { span, wallsOf } from "../../barriers/geometry"
import { append } from "../../battlemaps/geometry"
import { portals } from "../../battlemaps/reconciliation"
import { intersects } from "../../battlemaps/validation"
import { graph as graphSchema, type Graph } from "../../barriers/schema"
import { validateBarrierGraph } from "../../barriers/graph"
import { Versions } from "../../models/battlemaps"
import { MapVersions } from "../../models/maps"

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
 * Rascunhos anteriores ao DND-117 (sem `savedAt`): o salvamento efetivo é a revisão gravada pela operação Salvar mapa,
 * mesmo quando salva de novo um conteúdo idêntico. `save` marca `data.saved` com a própria revisão, e a assinatura da
 * operação (`route.ts`: `[id, cmd, If-Match, X-Access-Version, corpo]`) confirma que o comando foi `save`, e não um
 * descarte que voltou ao conteúdo salvo. Vale o mais recente desses salvamentos entre todos os rascunhos.
 */
async function legacySave(campaignId: string, filter: Record<string, unknown>, session: ClientSession | null) {
    const rows = await Versions.find({ ...filter, $expr: { $eq: ["$data.saved", "$revision"] } })
        .select("id revision createdAt signature data.lastSaved")
        .session(session)
        .lean<{ id: string; revision: number; createdAt: Date; signature: string; data: { lastSaved?: { graph?: unknown } } }[]>()
    if (!rows.length) return undefined
    const campaign = await CampaignModel.findById(campaignId).select("accessVersion").session(session).lean()
    const versions = Array.from({ length: Math.max(1, campaign?.accessVersion ?? 1) + 1 }, (_, n) => n)
    const saved = (row: (typeof rows)[number]) =>
        versions.some(
            (v) =>
                createHash("sha256")
                    .update(JSON.stringify([row.id, "save", row.revision - 1, v, {}]))
                    .digest("hex") === row.signature,
        )
    let best: { at: number; graph?: unknown } | undefined
    for (const row of rows) {
        const at = new Date(row.createdAt).getTime()
        if ((!best || at >= best.at) && saved(row)) best = { at, graph: row.data.lastSaved?.graph }
    }
    return best?.graph
}

const doorKeys = (g: Graph) => new Set(portals(g).map(fingerprint))

/** A geometria salva tem parede ou vão de porta ainda ausente do grafo da cena. */
export function missingFrom(current: Graph, saved: Graph) {
    const present = new Set([...wallsOf(current).values()].map(fingerprint)),
        doors = doorKeys(current)
    return (
        [...wallsOf(saved).values()].some((s) => !present.has(fingerprint(s))) || portals(saved).some((o) => !doors.has(fingerprint(o)))
    )
}

/**
 * Mescla a geometria salva no grafo da cena sem apagar ajustes. Paredes equivalentes conservam IDs e o estado das portas
 * já existentes; vãos ausentes entram na parede equivalente da cena com o estado aprovado. Parede nova que cruza uma da
 * cena ou vão que se sobrepõe a uma porta diferente da cena são conflitos e pedem revisão no battlemap.
 */
export function mergeSaved(before: Graph, saved: Graph) {
    const result = structuredClone(before),
        existing = wallsOf(before),
        prior = new Map([...existing].map(([id, s]) => [fingerprint(s), id]))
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
            doors.forEach(({ locked, open, secret }, n) =>
                Object.assign(result.doors[result.doors.length - doors.length + n], { locked, open, secret }),
            )
            continue
        }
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

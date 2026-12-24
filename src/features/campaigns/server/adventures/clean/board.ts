import { isDeepStrictEqual } from "node:util"
import type { AtlasMarkDoc, AtlasNodeDoc } from "../../../models/atlas"
import type { BarrierRow } from "../../../models/barriers"
import type { Versions } from "../../../models/battlemaps"
import type { PassageRow, PlaceRow } from "../../../models/floors"
import type { MapAssets, Maps, MapVersions } from "../../../models/maps"
import type { Scenes } from "../../../models/scenes"
import type { Row, TokenAssets } from "../../../models/tokens"
import type { Graph } from "../../../barriers/schema"
import type { Content } from "../../../battlemaps/schema"
import type { Token } from "../../../tokens/schema"
import { kept, keptIn, without, type CleanContext, type DocOf } from "./common"

/** Mapas, cenas, tokens e atlas: a preparação do lugar vai; a mesa publicada, a névoa e o que se moveu no jogo ficam. */

type WithId<T> = T & { _id: unknown }
const made = (doc: { _id: unknown }, ctx: CleanContext) => ({ createdBy: ctx.ownerId, operation: `copy:${String(doc._id)}` })
const MASTER_ONLY = { mode: "master" as const, memberIds: [] as string[] }

/* ------------------------------------------------------------------ mapas */

export type MapRow = WithId<DocOf<typeof Maps>>
export const cleanMap = (doc: MapRow, ctx: CleanContext): MapRow | null => (ctx.has(doc.currentVersionId) ? { ...doc, ...made(doc, ctx), updatedBy: ctx.ownerId, revision: 1 } : null)

export type MapVersionRow = WithId<DocOf<typeof MapVersions>>
export const cleanMapVersion = (doc: MapVersionRow, ctx: CleanContext): MapVersionRow | null => (ctx.has(doc.mapId) && ctx.has(doc.assetId) ? { ...doc, ...made(doc, ctx), command: `copy:${String(doc._id)}` } : null)

export type MapAssetRow = WithId<DocOf<typeof MapAssets>>
/**
 * `origin` só importa pela versão de que a imagem herda a grade e as paredes. A página ou o arquivo de onde ela foi recortada pode não ir,
 * então a origem passa a ser essa versão. `mapOf` diz de que mapa ela é.
 */
export function cleanMapAsset(doc: MapAssetRow, ctx: CleanContext, mapOf: (versionId: string) => string | undefined): MapAssetRow | null {
    if (doc.state !== "ready") return null
    const { origin, video, ...rest } = doc
    const from = origin?.kept && ctx.has(origin.kept) ? mapOf(origin.kept) : undefined
    return {
        ...rest,
        ...made(doc, ctx),
        ...(origin?.kept && from ? { origin: { source: { source: "map", id: from, versionId: origin.kept }, edit: origin.edit, kept: origin.kept } } : {}),
        ...(video ? { video: without(video, "until") } : {}),
    }
}

export type BattlemapRow = WithId<DocOf<typeof Versions>>
/** O último estado do rascunho, sem trabalho em curso nem a cena de onde foi aberto: as revisões dela recomeçam no destino. */
export function cleanBattlemap(doc: BattlemapRow, ctx: CleanContext): BattlemapRow | null {
    const { data } = doc
    const goes = (content: Content | undefined) => (content && (!content.asset || ctx.has(content.asset)) ? content : undefined)
    const lastSaved = goes(data.lastSaved)
    const current = goes(data.current) ?? lastSaved
    if (!current || (data.versionId && !ctx.has(data.versionId))) return null
    const accepted = goes(data.accepted)
    const rest = without(data, "job", "running", "repairing", "verifying", "error", "failure", "scene", "stamp", "sceneRevision", "original", "accepted", "lastSaved")
    return {
        ...doc,
        owner: ctx.ownerId,
        operation: `copy:${String(doc._id)}`,
        signature: `copy:${String(doc._id)}`,
        data: { ...rest, current, ...(accepted ? { accepted } : {}), ...(lastSaved ? { lastSaved } : {}) },
    }
}

/* ------------------------------------------------------------------ cenas */

export type SceneRow = WithId<DocOf<typeof Scenes>>
export function cleanScene(doc: SceneRow, ctx: CleanContext): SceneRow | null {
    if (!ctx.has(doc.mapId) || !ctx.has(doc.mapVersionId)) return null
    return { ...without(doc, "drawingRevision"), revision: 1, tokenRevision: 1, createdBy: ctx.ownerId, updatedBy: ctx.ownerId }
}

const closed = (graph: Graph): Graph => ({ ...graph, doors: graph.doors.map((door) => ({ ...door, open: false })) })
/** `played`: a cena já foi à mesa. Uma porta aberta nela pode ter sido o grupo, então todas voltam fechadas. */
export function cleanBarriers(doc: WithId<BarrierRow>, ctx: CleanContext, { played, stamp }: { played: boolean; stamp: string }): WithId<BarrierRow> | null {
    if (!ctx.has(doc.sceneId)) return null
    const graph = doc.draft ?? doc.live
    return { ...without(doc, "draft", "base", "baseMap", "draftStamp"), live: played ? closed(graph) : graph, stamp }
}

/** Uma mudança de um token na mesa. O nome dos campos fica guardado mesmo depois que o histórico reversível é apagado. */
export interface TokenStep {
    sceneId: string
    /** Contador da mesa nesta cena quando o token mudou: só cresce, e só vale dentro dela. `Infinity`: a volta de uma troca antiga, que não o guardou. */
    sequence: number
    fields: ReadonlySet<string>
    /** O token nasceu nesta mudança. */
    born?: boolean
    /** Trocou de andar, para esta cena: a preparação pendente dele passou a ter o lugar da chegada. */
    to?: string
    /** Como ele estava. Ausente: o histórico não guarda mais. */
    before?: Token | null
}
export interface TokenPast {
    /** Em qualquer ordem: quem ordena é `stepsInOrder`. */
    steps: readonly TokenStep[]
    /** Mudanças de antes da T19 que não dizem mais de quem foram. */
    blanks: readonly Pick<TokenStep, "sceneId" | "sequence">[]
}

/**
 * As mudanças de um token na ordem em que aconteceram, e a cena em que ele começou. Um token está num andar por vez: percorre-se cada cena
 * pelo contador dela até a troca que o leva à próxima. Nem o id nem a hora dos registros servem: o de uma troca nasce com o pedido, e
 * processos diferentes não os geram em ordem. `sceneId`: onde ele está agora. `null`: falta alguma troca no histórico.
 */
export function stepsInOrder(steps: readonly TokenStep[], sceneId: string): { home: string; steps: TokenStep[] } | null {
    // Toda cena é deixada tantas vezes quanto recebe o token, menos a primeira, deixada uma vez a mais, e a de agora.
    const left = new Map([[sceneId, 1]])
    for (const { sceneId: from, to } of steps) {
        if (!to) continue
        left.set(from, (left.get(from) ?? 0) + 1)
        left.set(to, (left.get(to) ?? 0) - 1)
    }
    const [[home, times], ...others] = [...left].filter(([, count]) => count !== 0) as [[string, number], ...[string, number][]]
    if (others.length || times !== 1) return null

    const at = (scene: string) => steps.filter((step) => step.sceneId === scene).sort((a, b) => a.sequence - b.sequence)
    const waiting = new Map([...new Set(steps.map((step) => step.sceneId))].map((scene) => [scene, at(scene)]))
    const walked: TokenStep[] = []
    let here = home
    for (let step = waiting.get(here)?.shift(); step; step = waiting.get(here)?.shift()) {
        walked.push(step)
        here = step.to ?? here
    }
    if (walked.length === steps.length && steps.every((step) => step.sequence < Infinity)) return { home, steps: walked }

    // Sem saber quando foi uma volta, só é certo o que veio até ele deixar a primeira cena. Do resto, não se diz como estava antes.
    const own = at(home)
    const sure = own.slice(0, own.findIndex((step) => step.to) + 1 || own.length)
    if (!sure.length) return null
    return { home, steps: [...sure, ...steps.filter((step) => !sure.includes(step)).map(({ before: _before, ...step }) => step)] }
}

/**
 * O token como o mestre o preparou, e em que cena. A revisão não diz se ele mudou na mesa: publicar a cena de novo dá outra a ele, com o
 * lugar em que o grupo o deixou. Quem diz são as mudanças: cada campo tocado na mesa volta ao valor de antes da primeira delas, e o que o
 * mestre mudou depois na preparação continua. `lost`: o lugar de antes não existe mais, então o token fica de fora e o mestre é avisado.
 * `null`: nasceu na mesa ou já tinha saído da preparação.
 */
export function tokenBefore(row: Pick<Row, "sceneId" | "live" | "draft" | "base">, past: TokenPast): { token: Token | "lost"; sceneId: string } | null {
    const { sceneId, live, draft, base } = row
    const value = draft === null ? null : (draft ?? live)
    if (!value) return null
    const known = stepsInOrder(past.steps, sceneId)
    if (!known) return { token: "lost", sceneId }
    const { steps } = known
    const [first] = steps
    if (live && past.blanks.some((blank) => blank.sceneId === known.home && blank.sequence < (first?.sequence ?? value.revision + 1))) return { token: "lost", sceneId }
    if (!first) return { token: value, sceneId }
    if (first.born || first.before === null) return null
    // Preparado a partir de como estava antes de a mesa mexer nele.
    if (draft && base && base.revision < first.sequence && !steps.some((step) => step.to)) return { token: draft, sceneId }

    const token: Record<string, unknown> = { ...value }
    let home = sceneId
    for (const field of new Set(steps.flatMap((step) => [...step.fields])) as Set<keyof Token>) {
        if (draft && base && !isDeepStrictEqual(draft[field], base[field])) continue
        const step = steps.find(({ fields }) => fields.has(field))!
        if (field === "position") home = step.sceneId
        if (step.before) {
            if (step.before[field] === undefined) delete token[field]
            else token[field] = step.before[field]
        } else if (field === "position") return { token: "lost", sceneId: home }
        // Na dúvida, escondido: mostrar uma emboscada ao outro grupo não tem volta.
        else if (field === "hidden") token.hidden = true
    }
    return { token: token as Token, sceneId: home }
}

/** No destino, todo token está só na preparação da cena, como numa cena que nunca foi publicada. */
export function cleanToken(row: WithId<Row>, token: Token, ctx: CleanContext): WithId<Row> | null {
    if (!ctx.has(row.sceneId) || token.kind === "character") return null
    if (token.kind === "npc" && !ctx.has(token.npcId)) return null
    if (token.kind === "image" && !ctx.has(token.assetId)) return null
    return { ...without(row, "base"), live: null, draft: { ...token, revision: 1 } }
}

export type TokenAssetRow = WithId<DocOf<typeof TokenAssets>>
export function cleanTokenAsset(doc: TokenAssetRow, ctx: CleanContext): TokenAssetRow | null {
    if (doc.state !== "ready") return null
    const { mediaId, ...rest } = doc
    return { ...rest, operation: `copy:${String(doc._id)}`, ...(mediaId && ctx.has(mediaId) ? { mediaId } : {}) }
}

export function cleanPlace(doc: WithId<PlaceRow>, ctx: CleanContext): WithId<PlaceRow> | null {
    const floors = doc.floors.filter((floor) => ctx.has(floor.sceneId))
    return floors.length ? ({ ...doc, floors, revision: 1, operation: `copy:${String(doc._id)}`, updatedBy: ctx.ownerId } as WithId<PlaceRow>) : null
}
export const cleanPassage = (doc: WithId<PassageRow>, ctx: CleanContext): WithId<PassageRow> | null =>
    ctx.has(doc.placeId) && ctx.has(doc.a.sceneId) && ctx.has(doc.b.sceneId) ? { ...doc, revision: 1, operation: `copy:${String(doc._id)}`, updatedBy: ctx.ownerId } : null

/* ------------------------------------------------------------------ atlas */

const hidden = (doc: { _id: unknown }, ctx: CleanContext) => ({ ...made(doc, ctx), updatedBy: ctx.ownerId, visibility: MASTER_ONLY, revision: 1 })

export function cleanAtlasNode(doc: AtlasNodeDoc, ctx: CleanContext): AtlasNodeDoc | null {
    if (!ctx.has(doc.entryId)) return null
    const mapped = ctx.has(doc.mapId) && ctx.has(doc.masterVersionId)
    return {
        ...without(doc, "lastOperation"),
        ...hidden(doc, ctx),
        parentId: kept(doc.parentId, ctx),
        mapId: mapped ? doc.mapId : null,
        masterVersionId: mapped ? doc.masterVersionId : null,
        playerVersionId: mapped ? kept(doc.playerVersionId, ctx) : null,
        sceneIds: keptIn(doc.sceneIds, ctx),
    }
}
/** A marca que só apontava para um registro que não vai não diz mais nada. */
export function cleanAtlasMark(doc: AtlasMarkDoc, ctx: CleanContext): AtlasMarkDoc | null {
    const entryId = kept(doc.entryId, ctx)
    if (!ctx.has(doc.nodeId) || (doc.entryId && !entryId && !doc.label && (doc.shape === "point" || doc.shape === "label"))) return null
    return { ...without(doc, "lastOperation"), ...hidden(doc, ctx), entryId }
}

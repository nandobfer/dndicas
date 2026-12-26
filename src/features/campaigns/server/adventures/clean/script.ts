import type { EncounterDoc } from "../../../models/encounters"
import type { SceneDescriptionDoc } from "../../../models/scene-description"
import type { ScenePrepDoc } from "../../../models/scene-prep"
import type { SessionBlockDoc, SessionPrepDoc } from "../../../models/session-prep"
import type { PlaceSource } from "../../../scene-prep/schema"
import type { PrepContent, PrepRef } from "../../../session-prep/schema"
import { kept, without, type CleanContext } from "./common"
import { cleanTexts } from "./text"

/** Roteiro, encontros e lugares das cenas: o que está escrito vai; fila, pedidos pagos e o que já foi à mesa ficam. */

export function cleanPrep(doc: SessionPrepDoc, ctx: CleanContext): SessionPrepDoc | null {
    if (!ctx.has(doc._id)) return null
    const { claim: _claim, until: _until, failure: _failure, rewrite: _rewrite, editedAt: _edited, savedAt: _saved, heldAt: _held, finishedAt: _finished, metered: _metered, ...rest } = doc
    return {
        ...rest,
        instance: ctx.instance,
        ownerId: ctx.ownerId,
        config: { ...doc.config, guidance: "", scopes: doc.config.scopes.filter((scope) => ctx.has(scope.materialId)) },
        state: "ready",
        revision: 1,
        generation: 1,
        round: 0,
        batch: doc._id,
        waits: [],
        alone: [],
        // Lê fichas, publicações e notas do grupo: é refeito quando o mestre preparar de novo.
        context: null,
        wrote: [],
        progress: { stage: "scope", done: 0, total: 1 },
        gaps: [],
        trimmed: 0,
        attempts: 0,
        next: 0,
        startedAt: ctx.now,
        updatedAt: ctx.now,
        lastVersion: 0,
    }
}

export const ref = (value: PrepRef | null, ctx: CleanContext): PrepRef | null => (value?.type === "entry" && !ctx.has(value.id) ? null : value)
function contentRefs(content: PrepContent, ctx: CleanContext): PrepContent {
    if (content.kind === "npc") return { ...content, ref: ref(content.ref, ctx) }
    if (content.kind === "clue") return { ...content, ref: ref(content.ref, ctx), ways: content.ways.map((way) => ({ ...way, source: ref(way.source, ctx), sceneId: kept(way.sceneId, ctx) })) }
    if (content.kind === "encounter") return { ...content, ref: ref(content.ref, ctx), participants: content.participants.map((row) => ({ ...row, ref: ref(row.ref, ctx) })) }
    if (content.kind === "reward") return { ...content, items: content.items.map((row) => ({ ...row, ref: ref(row.ref, ctx) })) }
    return content
}

/** Escritos sobre um grupo: contam o que ele viveu ou falam dos personagens dele. */
const ABOUT_PARTY: ReadonlySet<PrepContent["kind"]> = new Set(["recap", "resume", "spotlight"])
/** `lived`: a origem já tem personagens de jogadores ou partidas. */
export const blockGoes = (doc: Pick<SessionBlockDoc, "content" | "removed">, lived: boolean) => !doc.removed && !(lived && ABOUT_PARTY.has(doc.content.kind))

export function cleanBlock(doc: SessionBlockDoc, ctx: CleanContext, lived: boolean): SessionBlockDoc | null {
    if (!blockGoes(doc, lived) || !ctx.has(doc.sessionId) || (doc.sceneId && !ctx.has(doc.sceneId))) return null
    const { home, suggestion, ...rest } = doc
    return cleanTexts(
        {
            ...rest,
            ...(home && ctx.has(home) ? { home } : {}),
            content: contentRefs(doc.content, ctx),
            suggestion: suggestion && { ...suggestion, content: contentRefs(suggestion.content, ctx) },
            revision: 1,
            updatedAt: ctx.now,
        },
        ctx,
    )
}

export function cleanEncounter(doc: EncounterDoc, ctx: CleanContext): EncounterDoc | null {
    if (!ctx.has(doc._id) || !ctx.has(doc.sessionId)) return null
    const sceneId = kept(doc.sceneId, ctx)
    return cleanTexts(
        {
            ...doc,
            sceneId,
            mapKey: sceneId ? doc.mapKey : null,
            units: doc.units.filter((unit) => ctx.has(unit.key.split(":")[0])).map((unit) => (sceneId ? unit : { ...unit, position: null })),
            party: [],
            areas: sceneId ? doc.areas : [],
            waves: doc.waves.map((wave) => ({ ...wave, entryId: sceneId ? wave.entryId : null, appliedAt: null })),
            revision: 1,
            started: null,
            outcome: null,
            runs: [],
            updatedAt: ctx.now,
        },
        ctx,
    )
}

const sourceGoes = (source: PlaceSource, ctx: CleanContext) => ctx.has(source.id) && (source.source !== "map" || ctx.has(source.versionId))
/** O lugar da cena, com o mapa e a conferência prontos. Pela metade, volta a pedir a imagem. */
export function cleanScenePrep(doc: ScenePrepDoc, ctx: CleanContext): ScenePrepDoc | null {
    if (!ctx.has(doc._id) || !ctx.has(doc.sessionId)) return null
    const { claim: _claim, until: _until, metered: _metered, ground, ...rest } = doc
    const source = doc.source && sourceGoes(doc.source, ctx) ? doc.source : null
    const { mapId, versionId, assetId } = doc.image
    const pictured = doc.image.state === "done" && [mapId, versionId, assetId].every((id) => !id || ctx.has(id)) && Boolean(mapId || assetId)
    const sceneId = kept(doc.scene.sceneId, ctx)
    const candidates = doc.origin.candidates.filter((candidate) => sourceGoes(candidate.source, ctx))
    return cleanTexts(
        {
            ...rest,
            instance: ctx.instance,
            createdBy: ctx.ownerId,
            revision: 1,
            origin: { state: candidates.length || source ? "done" : "idle", candidates },
            source,
            edit: source ? doc.edit : null,
            ...(pictured && ground ? { ground } : {}),
            image: pictured ? { state: "done", turn: doc.image.turn, mapId: mapId ?? null, versionId: versionId ?? null, assetId: assetId ?? null } : { state: "idle", turn: 0 },
            review: pictured && (doc.review.state === "done" || doc.review.state === "waiting") ? doc.review : { state: "idle", findings: [] },
            inspection: null,
            scene: pictured && sceneId && doc.scene.state === "done" ? { state: "done", turn: doc.scene.turn, sceneId } : { state: "idle", turn: 0, sceneId },
            tasks: [],
            attempts: 0,
            next: 0,
            createdAt: ctx.now,
            updatedAt: ctx.now,
        },
        ctx,
    )
}

export function cleanDescription(doc: SceneDescriptionDoc, ctx: CleanContext): SceneDescriptionDoc | null {
    if (!ctx.has(doc._id)) return null
    return cleanTexts({ ...without(doc, "filled", "operations"), createdBy: ctx.ownerId, revision: 1, job: null, failure: null, createdAt: ctx.now, updatedAt: ctx.now }, ctx)
}

import type { Types } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { campaignDefaultsSchema } from "../../format/schema"
import { CampaignModel } from "../../models"
import { Assets } from "../../models/media"
import { pregenBatches, pregenDrafts, type PregenDraftDoc } from "../../models/pregen-drafts"
import { Pregens } from "../../models/pregens"
import { balanceOf, type PregenBalanceRow } from "../../pregens/balance"
import { PREGEN_PART_LABELS, PREGEN_PARTS, pregenFailureText, type PregenPart } from "../../pregens/constants"
import type { PregenDraftDto, PregenDraftsDto, PregenEstimateDto, PregenPartDto, PregenSpentDto } from "../../pregens/dto"
import type { Master } from "../materials/access"
import { priceOf } from "../structure/costs"
import { checkSheet, loadCheckCatalog, type PregenCheck } from "./check"
import { plainText, readContext, usesOf } from "./context"
import { pregenSpent } from "./costs"
import { marksOf, STORY_FIELDS, type StoredPregen } from "./marks"

/** Leitura da revisão (DND-170), montada campo a campo: contexto, pedidos, posse e chaves de arquivo não saem do servidor. */

export type PregenRow = StoredPregen & { _id: Types.ObjectId; revision: number; available: boolean; claimedBy?: string; portraitAsset?: string; review?: boolean }

const storyWritten = (doc: PregenRow) => STORY_FIELDS.some((key) => plainText(String((doc.sheet as unknown as Record<string, unknown>)[key] ?? "")))
const guideWritten = (doc: PregenRow) => Object.values(doc.brief?.holder ?? {}).some((text) => text.trim())

/** O que impede a aprovação além da ficha. Um texto que a IA não terminou pode ter sido escrito pelo mestre. */
export function textBlocks(draft: PregenDraftDoc, doc: PregenRow): string[] {
    if (draft.busy) return ["Ainda está sendo criado."]
    return [...(storyWritten(doc) ? [] : ["Falta a história."]), ...(guideWritten(doc) ? [] : ["Falta o guia de quem vai jogar."])]
}
/** O mestre mudou o que a IA escreveu. */
export function editedParts(draft: PregenDraftDoc, doc: PregenRow): PregenPart[] {
    const marks = marksOf(doc)
    return PREGEN_PARTS.filter((part) => draft.parts[part].written !== undefined && draft.parts[part].written !== marks[part])
}
export const masterOnlyPortraits = async (campaignId: string, docs: readonly PregenRow[]) => {
    const ids = docs.flatMap((doc) => doc.portraitAsset ?? [])
    return new Set(ids.length ? (await Assets.find({ campaignId, _id: { $in: ids }, exposure: "master" }).select("_id").lean()).map((row) => String(row._id)) : [])
}

function draftDto(draft: PregenDraftDoc, doc: PregenRow | undefined, check: PregenCheck | undefined, hidden: ReadonlySet<string>, spent: PregenSpentDto | null): PregenDraftDto {
    const { concept } = draft
    const edited = new Set(doc ? editedParts(draft, doc) : [])
    const sheetAt = draft.parts.sheet.at ?? 0
    const parts = Object.fromEntries(
        PREGEN_PARTS.map((part): [PregenPart, PregenPartDto] => {
            const row = draft.parts[part]
            const stale = part !== "sheet" && row.state === "ready" && (row.at ?? 0) < sheetAt
            return [part, { state: row.state, failure: row.failure && pregenFailureText(part, row.failure), code: row.failure, problems: row.problems ?? [], edited: edited.has(part), stale }]
        }),
    ) as Record<PregenPart, PregenPartDto>
    const old = PREGEN_PARTS.filter((part) => part !== "portrait" && parts[part].stale)
    const approved = draft.status === "approved"
    const blocks = doc && check ? [...textBlocks(draft, doc), ...check.blocks] : [draft.busy ? "Ainda está sendo criado." : "A ficha não foi criada."]
    const portraitMissing = !doc?.portraitKey
    const exposure = Boolean(doc?.portraitAsset && hidden.has(doc.portraitAsset))
    const sheet = doc?.sheet as unknown as Record<string, string | null> | undefined
    const names = sheet ? [plainText(sheet.race), plainText(sheet.class)] : [concept?.race.name, concept?.class.name]
    return {
        id: draft._id,
        revision: draft.revision,
        batchId: draft.batchId,
        pregenId: draft.pregenId,
        sheetRevision: doc?.revision ?? null,
        name: plainText(sheet?.name) || concept?.name || "Sem nome",
        summary: [...names.filter(Boolean), `Nível ${check?.stats.level ?? draft.level}`].join(" · "),
        photo: sheet?.photo ?? null,
        approved,
        busy: draft.busy,
        parts,
        blocks,
        warnings: [...(draft.swapped ?? []), ...(check?.warnings ?? []), ...(old.length ? [`A ficha mudou depois de escrever: ${old.map((part) => PREGEN_PART_LABELS[part]).join(" e ")}. Confira se ainda combinam.`] : [])],
        portraitMissing,
        exposure,
        ready: !approved && !blocks.length && !portraitMissing && !exposure,
        locked: Boolean(doc && (doc.available || doc.claimedBy)),
        stats: check?.stats ?? null,
        spent,
    }
}

const ROW = "sheet items spells attacks traits feats brief portraitKey portraitAsset revision available claimedBy review"
export const readRows = (campaignId: string) => Pregens.find({ campaignId, active: true }).select(ROW).sort({ createdAt: 1, _id: 1 }).lean<PregenRow[]>()

export async function readPregenDrafts(master: Master): Promise<PregenDraftsDto> {
    const { campaignId, userId } = master
    const [batches, drafts, rows, campaign, { settings }] = await Promise.all([
        pregenBatches().find({ campaignId, dismissed: { $ne: true } }).sort({ createdAt: -1 }).limit(20).toArray(),
        pregenDrafts().find({ campaignId, status: { $ne: "discarded" } }).sort({ createdAt: 1, n: 1 }).toArray(),
        readRows(campaignId),
        CampaignModel.findById(campaignId).select("defaults").lean(),
        loadCampaignStructurer(),
    ])
    const [ai, media, catalog, hidden, spent] = await Promise.all([
        structurerAvailability(settings),
        Promise.all([import("../media/access"), import("../media/generations")]).then(async ([{ actor }, { availability }]) => availability(await actor(campaignId, userId))),
        loadCheckCatalog(rows),
        masterOnlyPortraits(campaignId, rows),
        pregenSpent(campaignId, userId, [...batches, ...drafts]),
    ])
    const byId = new Map(rows.map((row) => [String(row._id), row]))
    const checks = new Map(rows.map((row) => [String(row._id), checkSheet(row, catalog)]))
    const { players, level } = campaignDefaultsSchema.partial().safeParse(campaign?.defaults ?? {}).data ?? {}
    // O equilíbrio é do banco inteiro: os que o mestre já tinha contam no grupo.
    const balance = rows.map((row): PregenBalanceRow => ({ id: String(row._id), name: plainText(row.sheet.name) || "Sem nome", role: row.brief?.public?.role ?? null, stats: checks.get(String(row._id))!.stats }))
    const open = new Set(drafts.filter((draft) => draft.status === "draft").map((draft) => draft.batchId))
    return {
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : "O agente que cria os personagens não está disponível agora. Avise o administrador ou monte a ficha à mão." },
        images: media.available,
        defaults: { count: players ?? null, level: level ?? null },
        batches: batches
            .filter((batch) => batch.state !== "ready" || open.has(batch._id))
            .map((batch) => ({ id: batch._id, revision: batch.revision, count: batch.count, level: batch.level, state: batch.state, failure: batch.failure && pregenFailureText("sheet", batch.failure), createdAt: new Date(batch.createdAt).toISOString(), spent: spent?.get(batch._id) ?? null })),
        drafts: drafts.map((draft) => draftDto(draft, byId.get(draft.pregenId ?? ""), checks.get(draft.pregenId ?? ""), hidden, spent?.get(draft._id) ?? null)),
        balance: balanceOf(balance),
    }
}

/** Tamanho médio de cada pedido, em tokens. O contexto da aventura entra pelo tamanho que tem hoje. */
const ASKS = { group: { input: 6000, output: 200 }, concept: { input: 1500, output: 500 }, sheet: { input: 14000, output: 1800 }, story: { input: 3000, output: 2000 }, guide: { input: 4000, output: 1800 } }
const CONTEXT_MAX = 60000
export async function estimatePregens(master: Master, { count, portraits }: { count: number; portraits: boolean }): Promise<PregenEstimateDto> {
    const { campaignId, userId } = master
    const [context, { settings }, [{ actor }, { availability }]] = await Promise.all([readContext(campaignId), loadCampaignStructurer(), Promise.all([import("../media/access"), import("../media/generations")])])
    const size = (texts: readonly string[]) => Math.min(CONTEXT_MAX, Math.ceil(texts.join("").length / 3.5))
    const all = size(Object.values(context))
    const each = [ASKS.sheet, { ...ASKS.story, input: ASKS.story.input + size([context.public]) }, { ...ASKS.guide, input: ASKS.guide.input + all }]
    const asks = [{ input: ASKS.group.input + all, output: ASKS.group.output * count }, { input: ASKS.concept.input + size([context.public, context.party, context.offered]), output: ASKS.concept.output * count }, ...Array.from({ length: count }, () => each).flat()]
    const [prices, media] = await Promise.all([priceOf(settings, [asks]), portraits ? actor(campaignId, userId).then(availability) : null])
    return { characters: count, images: portraits ? count : 0, uses: usesOf(context), usd: prices[0] ?? null, generator: media?.available ?? true }
}

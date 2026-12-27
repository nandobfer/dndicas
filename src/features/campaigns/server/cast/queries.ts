import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { withBasePath } from "@/lib/base-path"
import { IMAGE_FAILURES, SHEET_FAILURES } from "../../cast/constants"
import type { CastDto, CastEstimateDto, CastMemberDto, CastOptionDto, CastSpentDto } from "../../cast/dto"
import { openIssues, optionalNotes } from "../../cast/issues"
import { slotName } from "../../cast/match"
import type { CastPrepareInput } from "../../cast/schema"
import { tokenSide } from "../../cast/token-size"
import { CampaignModel, MemberModel } from "../../models"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { Npcs } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { Tokens } from "../../models/tokens"
import { userLabels } from "../dto"
import type { Master } from "../materials/access"
import { priceOf } from "../structure/costs"
import { sourcesDto } from "../structure/queries"
import { planOf } from "./commands"
import { castSpent } from "./costs"
import { fixesOf, type FixPlan } from "./fix"
import { catalogPortrait, countOf, syncCast, type CastStock } from "./sync"

/** Leitura do elenco (DND-135), montada campo a campo: posse, fila e chaves de arquivo não saem do servidor. */

interface SheetRow {
    name: string
    hp: { current: number; max: number; temp: number }
    image: string | null
    size: unknown
    formula: string
}
async function sheetsOf(campaignId: string, ids: readonly string[]) {
    const rows = await Npcs.find({ campaignId, active: true, _id: { $in: [...ids] } }).select({ hpCurrent: 1, hpMax: 1, hpTemp: 1, "statBlock.name": 1, "statBlock.image": 1, "statBlock.size": 1, "statBlock.hitPointsFormula": 1 }).lean()
    return new Map<string, SheetRow>(
        rows.map((row) => {
            const block = row.statBlock as { name?: string; image?: string; size?: string; hitPointsFormula?: string }
            return [String(row._id), { name: block.name ?? "", hp: { current: row.hpCurrent, max: row.hpMax, temp: row.hpTemp ?? 0 }, image: block.image || null, size: block.size, formula: block.hitPointsFormula ?? "" }]
        }),
    )
}
async function placedIn(campaignId: string, ids: readonly string[]) {
    const out = new Map<string, Set<string>>()
    if (!ids.length) return out
    const rows = await Tokens.find({ campaignId, $or: [{ "live.npcId": { $in: [...ids] } }, { "draft.npcId": { $in: [...ids] } }] }).select({ sceneId: 1, live: 1, draft: 1 }).lean()
    for (const row of rows) {
        const token = row.draft === undefined ? row.live : row.draft
        if (token && "npcId" in token) out.set(String(token.npcId), (out.get(String(token.npcId)) ?? new Set()).add(row.sceneId))
    }
    return out
}

function memberDto(doc: CastMemberDoc, stock: CastStock, names: ReadonlyMap<string, string>, sheets: ReadonlyMap<string, SheetRow>, placed: ReadonlyMap<string, ReadonlySet<string>>, campaignId: string, spent: CastSpentDto[] | null, fixable: FixPlan | undefined): CastMemberDto {
    const option = (id: string): CastOptionDto[] => (names.has(id) ? [{ id, name: names.get(id)! }] : [])
    const { choice } = doc.sheet
    const held = choice?.kind === "linked" ? [] : doc.slots.flatMap((slot) => { const sheet = slot.npcId && sheets.get(slot.npcId); return sheet ? [{ hpMax: sheet.hp.max, formula: sheet.formula }] : [] })
    const written = doc.slots.map((slot) => slot.npcId && sheets.get(slot.npcId)).find(Boolean)
    return {
        id: doc._id,
        revision: doc.revision,
        name: doc.name || (doc.entryId && names.get(doc.entryId)) || "Sem nome",
        places: doc.places,
        listed: doc.listed,
        person: doc.person,
        keep: doc.keep,
        count: countOf(doc),
        scripted: doc.scripted,
        entry: doc.entryId ? (option(doc.entryId)[0] ?? null) : null,
        doubt: doc.doubt && !choice ? { entries: doc.doubt.entries.flatMap(option), creatures: doc.doubt.creatures.flatMap(option) } : null,
        sheet: { choice, guidance: doc.sheet.guidance, state: doc.sheet.state, failure: doc.sheet.failure && SHEET_FAILURES[doc.sheet.failure], rewriting: doc.sheet.task === "rewrite", creature: choice && "id" in choice ? (names.get(choice.id) ?? null) : null },
        image: { kind: doc.image.kind, chosen: doc.image.chosen, assetId: doc.image.assetId, prompt: doc.image.prompt, state: doc.image.state, failure: doc.image.failure && IMAGE_FAILURES[doc.image.failure], url: doc.image.assetId ? withBasePath(`/api/campaigns/${campaignId}/media/${doc.image.assetId}/file`) : null, catalog: catalogPortrait(doc, stock) },
        token: { ...doc.token, size: tokenSide(written ? written.size : doc.written?.size) },
        control: doc.control,
        hp: doc.hp,
        sheets: doc.slots.map((slot) => {
            const sheet = slot.npcId ? sheets.get(slot.npcId) : undefined
            return { n: slot.n, state: slot.state, npcId: slot.npcId, name: sheet?.name || slotName(doc.name, slot, doc.slots.length), hp: sheet?.hp ?? null, image: sheet?.image ?? null, scenes: [...(placed.get(slot.npcId ?? "") ?? [])] }
        }),
        trace: doc.trace,
        warnings: optionalNotes(doc),
        issues: openIssues(doc, held),
        fix: { available: !!fixable && !doc.fix?.tried, tried: !!fixable && !!doc.fix?.tried },
        suggestion: Object.keys(doc.suggestion ?? {}),
        review: doc.review,
        spent,
        busy: doc.busy,
    }
}

export async function readCast(master: Master, sessionId: string, save = true): Promise<CastDto> {
    const { campaignId } = master
    const [{ members, stock, scenes: script }, { settings }] = await Promise.all([syncCast(master, sessionId, save), loadCampaignStructurer()])
    const ids = members.flatMap((doc) => doc.slots.flatMap((slot) => slot.npcId ?? []))
    const [ai, sheets, placed, scenes, players, campaign, sources, spent, fixes] = await Promise.all([
        structurerAvailability(settings),
        sheetsOf(campaignId, ids),
        placedIn(campaignId, ids),
        Scenes.find({ campaignId }).select({ name: 1 }).sort({ updatedAt: -1 }).limit(300).lean(),
        MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ userId: 1 }).lean(),
        CampaignModel.findById(campaignId).select({ "table.activeScene.sceneId": 1, "table.floors.sceneId": 1 }).lean(),
        sourcesDto(campaignId, members.flatMap((doc) => doc.trace.flatMap((row) => row.sources))),
        castSpent(campaignId, members),
        fixesOf(members, { again: true }),
    ])
    const people = await userLabels(players.map((row) => row.userId))
    const names = new Map([...stock.records.flatMap((row) => (row.entryId ? [[row.entryId, row.names[0] ?? ""] as const] : [])), ...stock.creatures.map((row) => [row.id, row.names[0] ?? ""] as const)])
    const open = new Set([campaign?.table?.activeScene, ...(campaign?.table?.floors ?? [])].flatMap((row) => row?.sceneId ?? []).map(String))
    const linked = new Set(script.flatMap((scene) => scene.sceneId ?? []))
    return {
        campaignId,
        sessionId,
        canEdit: master.status === "active",
        ai: { available: ai.available, reason: ai.available ? null : SHEET_FAILURES.unavailable },
        members: members.map((doc) => memberDto(doc, stock, names, sheets, placed, campaignId, spent && (spent.get(doc._id) ?? []), fixes.get(doc._id))),
        scenes: scenes.map((row) => ({ id: String(row._id), name: row.name, linked: linked.has(String(row._id)), open: open.has(String(row._id)) })).sort((a, b) => Number(b.linked) - Number(a.linked)),
        players: players.map((row) => ({ id: String(row._id), name: people.get(row.userId)?.name ?? "Jogador" })),
        sources,
    }
}

/** Uma ficha: roteiro, trechos do livro e a criatura de base; a resposta é o bloco inteiro. */
const SHEET = { input: 9000, output: 3500 }
/** Acertar a vida: os trechos do livro e só a fórmula de volta. */
const FIX = { input: 4500, output: 100 }
export async function estimateCast(master: Master, sessionId: string, { items, images, fix }: CastPrepareInput): Promise<CastEstimateDto> {
    const { campaignId, userId } = master
    const docs = await castMembers().find({ campaignId, sessionId, _id: { $in: items.map((item) => item.id) } }).toArray()
    const fixes = await fixesOf(docs, { again: fix })
    const plans = docs.flatMap((doc) => {
        const plan = planOf(doc, images, fixes.get(doc._id))
        return plan ? [{ ...plan, generates: plan.image && (doc.image.kind === "generate" || doc.image.kind === "none") }] : []
    })
    const writes = plans.filter((plan) => plan.writes).length
    // Toda ficha escrita pode precisar de um acerto: o previsto é o máximo.
    const paid = plans.filter((plan) => plan.fix?.paid).length + writes
    const generates = plans.filter((plan) => plan.generates).length
    const [{ settings }, [{ actor }, { availability }]] = await Promise.all([loadCampaignStructurer(), Promise.all([import("../media/access"), import("../media/generations")])])
    const [prices, media] = await Promise.all([paid ? priceOf(settings, [[...Array.from({ length: writes }, () => SHEET), ...Array.from({ length: paid }, () => FIX)]]) : [0], generates ? actor(campaignId, userId).then(availability) : null])
    return {
        participants: plans.length,
        sheets: plans.reduce((sum, plan) => sum + plan.sheets, 0),
        records: plans.filter((plan) => plan.record).length,
        writes,
        usd: prices[0] ?? null,
        fixes: plans.filter((plan) => plan.fix).length,
        images: generates,
        generator: media?.available ?? true,
    }
}

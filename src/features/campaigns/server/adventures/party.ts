import { COPY_LIMITS as L } from "../../adventures/constants"
import { countedHeroes } from "../../adventures/party"
import { expectedPartySchema, type ExpectedParty } from "../../adventures/schema"
import type { PartyDto, PartyEncounterDto } from "../../adventures/types"
import { assess, suggest } from "../../encounters/difficulty"
import { gapText } from "../../encounters/view"
import { CampaignModel, MemberModel } from "../../models"
import { Characters } from "../../models/preparation"
import { sessionBlocks } from "../../models/session-prep"
import { loadEncounter, readEncounterScript } from "../encounters/load"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { planDocOf } from "../chapters/round"

export async function expectedPartyOf(campaignId: string): Promise<ExpectedParty | null> {
    const row = await CampaignModel.findById(campaignId).select("expectedParty").lean()
    return expectedPartySchema.safeParse(row?.expectedParty).data ?? null
}

/** Os encontros que ainda não começaram, lidos para o grupo que vai jogar (DND-146). A conta e a sugestão são as do próprio encontro. */
export async function readParty(master: Master, skip = 0): Promise<PartyDto> {
    const { campaignId } = master
    const expected = await expectedPartyOf(campaignId)
    const members = (await MemberModel.distinct("_id", { campaignId, status: "joined" })).map(String)
    const heroes = await Characters.find({ campaignId, active: true, memberId: { $in: members } }).select("sheet.name sheet.level").lean()
    const { nodes } = contentOf(await planDocOf(campaignId))
    const order = new Map(nodes.map((node, i) => [node.id, { title: node.title, i }]))
    const sceneSession = new Map(nodes.flatMap((node) => (node.kind === "scene" && node.parentId ? [[node.id, node.parentId] as const] : [])))
    const rows = (await sessionBlocks().find({ campaignId, "content.kind": "encounter", removed: { $ne: true } }).toArray())
        .flatMap((block) => {
            const sessionId = block.sceneId ? sceneSession.get(block.sceneId) : block.sessionId
            return sessionId && order.has(sessionId) ? [{ block, sessionId }] : []
        })
        .sort((a, b) => order.get(a.sessionId)!.i - order.get(b.sessionId)!.i || a.block.order - b.block.order || a.block._id.localeCompare(b.block._id))
    const items: PartyEncounterDto[] = []
    for (const { block, sessionId } of rows.slice(skip, skip + L.encounters)) {
        const state = await loadEncounter(master, sessionId, block._id, await readEncounterScript(master, sessionId, block._id))
        const { doc, units } = state
        const goal = heroes.length ? doc.target : (expected?.difficulty ?? doc.target)
        const assessment = assess(units, countedHeroes(state.heroes, expected), doc.waves, doc.terrain)
        const last = assessment.stages.at(-1)!
        items.push({
            sessionId,
            blockId: block._id,
            title: (block.content.kind === "encounter" && block.content.title) || "Encontro",
            session: order.get(sessionId)!.title,
            revision: doc.revision,
            target: doc.target,
            goal,
            enemies: last.enemies,
            xp: last.xp,
            rating: last.adjusted,
            gap: assessment.gaps[0] ? gapText(assessment.gaps[0]) : null,
            suggestion: doc.started ? null : suggest(units, assessment, goal),
        })
    }
    return { expected, heroes: heroes.map((row) => ({ name: row.sheet.name || "Personagem sem nome", level: row.sheet.level ?? null })), items, total: rows.length }
}

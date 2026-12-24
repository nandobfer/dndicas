import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { relevantRecords, type WikiRecord } from "../../analysis/matching"
import { isLived } from "../../chapters/sessions"
import { JournalEntries, JournalStates, type JournalEntryDoc, type JournalStateDoc } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { Characters } from "../../models/preparation"
import type { PrepContext, SessionPrepDoc } from "../../models/session-prep"
import { PLAN_KIND_LABELS, PLAN_SECTION_LABELS } from "../../plan/constants"
import type { PlanBlock } from "../../plan/schema"
import { STORY_PART_LABELS, STORY_PARTS } from "../../plan/story"
import { planTree } from "../../plan/tree"
import type { PlanNode } from "../../plan/types"
import { briefEntries, entriesOf } from "../../plan/view"
import { PREP_BLOCK_LABELS } from "../../session-prep/constants"
import { spotlightOf } from "../../session-prep/spotlight"
import { isMine } from "../../session-prep/scenes"
import { refsOf, textsOf, type PrepBlock } from "../../session-prep/types"
import { loadRecords } from "../analysis/records"
import { arcsContext } from "../arcs/context"
import { CHAPTER_RECORDS, clean, cut, fitRows, nodeLine, rows, stateText } from "../chapters/context"
import { freezeSources } from "../chapters/scope"
import { readFacts, livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { StageError } from "../structure/job"
import { excerptOf } from "../world/records"
import { loadPrepBlocks, scenesOf } from "./blocks"

/**
 * O que a IA sabe da campanha ao preparar uma sessão (DND-130). O que o grupo todo lê fica separado do que só o mestre ou
 * alguns jogadores sabem: a recapitulação é escrita sem nunca receber o segundo. É montado uma vez por rodada.
 */
const SIZE = { told: 12_000, secret: 8000, plan: 12_000, master: 14_000, story: 8000, chapter: 10_000, character: 1800 }
const RECORDS = 60

const briefText = (block: PlanBlock) => clean([block.text, ...block.ways.map((way) => way.text)].join(" "))
const milestoneText = ({ summary, milestone }: PlanNode) => clean([summary, ...[milestone?.conditions, milestone?.choices, milestone?.consequences].flatMap((list) => (list ?? []).map((row) => row.text))].join(" "))
export const blockLine = ({ content }: Pick<PrepBlock, "content">, max = 900) => `${PREP_BLOCK_LABELS[content.kind]}${content.title ? ` — ${content.title}` : ""}: ${cut(clean(textsOf(content).join(" ")), max)}`

/** Onde a sessão para e o que ela deixa em aberto: é disso que a seguinte parte. */
const OUTCOME: ReadonlySet<PrepBlock["content"]["kind"]> = new Set(["ending", "hook"])

/** O roteiro em texto, na ordem em que se lê. O desfecho tem lugar garantido: se não couber tudo, o que falta é detalhe de cena. */
export function scriptText(scenes: readonly PlanNode[], blocks: readonly PrepBlock[], max: number): string {
    const alive = blocks.filter((block) => !block.removed)
    const lines = (list: readonly PrepBlock[]) => list.map((block) => `- ${blockLine(block, 300)}`)
    const own = alive.filter((block) => !block.sceneId)
    const outcome = fitRows(lines(own.filter((block) => OUTCOME.has(block.content.kind))), max)
    const rest = [...scenes.flatMap((scene) => [nodeLine(scene, 400), ...lines(alive.filter((block) => block.sceneId === scene.id))]), ...lines(own.filter((block) => !OUTCOME.has(block.content.kind)))]
    return rows([fitRows(rest, Math.max(0, max - outcome.length - 1)), outcome])
}

async function peopleOf(campaignId: string, records: readonly WikiRecord[]) {
    const docs = await Characters.find({ campaignId, active: true })
        .select("sheet.name sheet.class sheet.level sheet.personalityTraits sheet.ideals sheet.bonds sheet.flaws sheet.history")
        .sort({ _id: 1 })
        .lean()
    return docs.map(({ _id, sheet }) => {
        const id = String(_id)
        const traits = [["Personalidade", sheet?.personalityTraits], ["Ideais", sheet?.ideals], ["Vínculos", sheet?.bonds], ["Defeitos", sheet?.flaws], ["História", sheet?.history]] as const
        return {
            id,
            name: sheet?.name || "Personagem",
            line: `${sheet?.name || "Personagem"}: ${sheet?.class || "classe não informada"}, nível ${sheet?.level ?? 1}`,
            entryId: records.find((record) => record.subject?.kind === "character" && record.subject.id === id)?.entry?.id ?? null,
            text: cut(rows(traits.map(([label, value]) => value?.trim() && `${label}: ${clean(value)}`)), SIZE.character),
        }
    })
}

export async function buildContext(doc: SessionPrepDoc, settings: CampaignStructurerSettings): Promise<PrepContext> {
    const { campaignId, _id: sessionId } = doc
    const [plan, state, records, arcs] = await Promise.all([CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>(), JournalStates.findOne({ campaignId }).lean<JournalStateDoc>(), loadRecords(campaignId, null), arcsContext(campaignId)])
    const content = contentOf(plan)
    const tree = planTree(content)
    const session = tree.byId.get(sessionId)
    const chapter = tree.byId.get(session?.parentId ?? "")
    if (session?.kind !== "session" || !chapter || isLived(content, sessionId, await livedEntries(campaignId, content))) throw new StageError("access", true)

    const scenes = scenesOf(content, sessionId)
    const sessions = tree.sequence.filter((node) => node.kind === "session")
    const at = sessions.indexOf(session)
    const previous = sessions[at - 1]
    // Num lote que pula sessões, a que acabou de ser preparada nem sempre é a vizinha: o roteiro dela entra à parte.
    const ready = sessions.slice(0, Math.max(0, at)).findLast((node) => doc.waits.includes(node.id) && !doc.alone.includes(node.id))
    const lead = ready === previous ? undefined : ready
    const scriptOf = async (node: PlanNode | undefined) => {
        if (!node) return ""
        const own = scenesOf(content, node.id)
        return scriptText(own, await loadPrepBlocks(campaignId, node.id, own.map((scene) => scene.id)), SIZE.plan / 2)
    }
    const [facts, blocks, previousScript, leadScript, people] = await Promise.all([
        readFacts(campaignId, content),
        loadPrepBlocks(campaignId, sessionId, scenes.map((scene) => scene.id)),
        scriptOf(previous),
        scriptOf(lead),
        peopleOf(campaignId, records),
    ])
    const party = new Set((await JournalEntries.distinct("_id", { campaignId, _id: { $in: facts.map((fact) => fact.entryId) }, "visibility.mode": "party" })).map(String))
    // `masterOnly` traz o texto do mestre: não vai para a recapitulação nem se a entrada for mostrada ao grupo neste instante.
    const isTold = (fact: (typeof facts)[number]) => party.has(fact.entryId) && !fact.masterOnly
    const factLine = (fact: (typeof facts)[number]) => `${fact.label ? `${fact.label} — ` : ""}${fact.title}: ${fact.excerpt}`

    /* o que o capítulo prevê para esta sessão e o resto dele */
    const brief = new Map(chapter.brief.map((block) => [block.id, block]))
    const planned = new Set([...(session.session?.covers ?? []).map((cover) => cover.id), ...tree.childrenOf(sessionId).flatMap((node) => (node.kind === "milestone" ? [node.id] : []))])
    const covers = [...planned].flatMap((id): PrepContext["covers"] => {
        const block = brief.get(id)
        if (block) return [{ id, label: PLAN_SECTION_LABELS[block.section], title: block.title || PLAN_SECTION_LABELS[block.section], text: cut(briefText(block), 1500) }]
        const node = tree.byId.get(id)
        return node ? [{ id, label: PLAN_KIND_LABELS[node.kind], title: node.title, text: cut(milestoneText(node), 1500) }] : []
    })
    const covered = new Set(covers.map((row) => row.id))
    const elsewhere = chapter.brief.filter((block) => !covered.has(block.id))

    /* o que é do mestre: escrito, travado ou criado por ele */
    const wrote = new Map(doc.wrote.map((row) => [row.id, row]))
    const alive = blocks.filter((block) => !block.removed)
    const manual = tree.childrenOf(sessionId).filter((node) => node.kind !== "scene" && !covered.has(node.id))

    /* quem e o que a sessão usa: primeiro o que ela cita, depois o capítulo e o que os textos nomeiam */
    const usable = records.filter((record) => CHAPTER_RECORDS.has(record.kind))
    const near = new Set([...tree.subtreeOf(sessionId).flatMap(entriesOf), ...briefEntries(chapter.brief.filter((block) => covered.has(block.id))), ...alive.flatMap((block) => refsOf(block.content).flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])))])
    const around = new Set([...chapter.involved, ...briefEntries(chapter.brief)])
    const text = [session.title, session.summary, doc.config.guidance, ...covers.flatMap((row) => [row.title, row.text]), ...scenes.flatMap((scene) => [scene.title, scene.summary])].map(clean).join("\n")
    const cited = (ids: ReadonlySet<string>) => usable.filter((record) => record.entry && ids.has(record.entry.id))
    const chosen = [...new Set([...cited(near), ...relevantRecords(usable, [], text, RECORDS), ...cited(around)])].slice(0, RECORDS)
    // A lista de registros não traz encontros: os do capítulo são buscados à parte.
    const encounters = await JournalEntries.find({ campaignId, deletedAt: null, kind: "encounter", _id: { $in: [...near, ...around] } }).select({ "draft.title": 1, "draft.body": 1 }).limit(20).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()

    const story = content.story && rows([...STORY_PARTS.map((part) => content.story![part] && `${STORY_PART_LABELS[part]}: ${clean(content.story![part])}`)])
    const spotlight = new Map(spotlightOf(people, facts.filter((fact) => !fact.masterOnly)).map((row) => [row.id, row]))
    const context = {
        session: { title: session.title, summary: clean(session.summary), chapter: chapter.title, chapterSummary: clean(chapter.summary), levels: chapter.levels ? `do ${chapter.levels.from} ao ${chapter.levels.to}` : "" },
        covers,
        chapterBrief: fitRows(elsewhere.map((block) => `${PLAN_SECTION_LABELS[block.section]}${block.title ? ` — ${block.title}` : ""}: ${cut(briefText(block), 500)}`), SIZE.chapter),
        told: fitRows(facts.filter(isTold).map(factLine), SIZE.told, true),
        secret: fitRows(facts.filter((fact) => !isTold(fact)).map(factLine), SIZE.secret, true),
        now: stateText(state?.publication),
        draft: state?.dirty ? stateText(state.draft) : "",
        master: fitRows([...alive.filter((block) => block.edited || block.locked).map((block) => blockLine(block)), ...manual.map((node) => nodeLine(node))], SIZE.master),
        story: cut(story ?? "", SIZE.story),
        arcs,
        before: rows([
            fitRows(sessions.slice(0, Math.max(0, at - 1)).map((node) => nodeLine(node, 300)), SIZE.plan / 2, true),
            lead && rows([`Preparada agora, antes desta e com outras no meio: ${nodeLine(lead, 1200)}`, leadScript]),
            previous && rows([`Sessão anterior: ${nodeLine(previous, 1200)}`, previousScript]),
        ]),
        after: fitRows(sessions.slice(at + 1).map((node) => nodeLine(node, 400)), SIZE.plan / 2),
        party: people.map((person) => person.line).join("\n"),
        characters: people.map(({ id, name, text }) => ({ id, name, text, seen: spotlight.get(id)!.seen, low: spotlight.get(id)!.low })),
        records: [
            ...chosen.map((record) => ({ id: record.id, kind: record.kind as string, title: record.title, role: record.entry ? excerptOf(record.entry.body, 300) : "", entryId: record.entry?.id ?? null })),
            ...encounters.map((row) => ({ id: `entry:${String(row._id)}`, kind: "encounter", title: row.draft.title, role: excerptOf(row.draft.body, 300), entryId: String(row._id) })),
        ],
        scenes: scenes.map((node) => {
            const { id, title, summary } = node
            const last = wrote.get(id)
            const pace = alive.find((block) => block.sceneId === id && block.content.kind === "pace")?.content
            return { id, title, summary: clean(summary), mine: isMine(node, last, alive), pace: pace?.kind === "pace" ? { type: pace.type, required: pace.required, minutes: pace.minutes } : null }
        }),
        blocks: blocks.map(({ id, sceneId, content: { kind, title }, removed }) => ({ id, sceneId, kind, title, out: removed })),
    }
    const sources = await freezeSources(doc, settings, [session.title, chapter.title, ...covers.map((row) => row.title), ...context.records.map((record) => record.title)])
    return { ...context, houseRules: sources.rules, sources }
}

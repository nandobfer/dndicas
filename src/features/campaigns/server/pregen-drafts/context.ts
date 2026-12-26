import { characterOptionsOf } from "../../character-options"
import { GROUP_EXPERIENCE_LABELS } from "../../format/constants"
import { campaignDefaultsSchema } from "../../format/schema"
import { CampaignModel } from "../../models"
import { JournalEntries, JournalStates, type JournalStateDoc } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { Characters } from "../../models/preparation"
import { Pregens } from "../../models/pregens"
import { PLAN_SECTION_LABELS } from "../../plan/constants"
import { STORY_PART_LABELS, STORY_PARTS } from "../../plan/story"
import { planTree } from "../../plan/tree"
import type { PregenContext } from "../../pregens/types"
import { loadRecords } from "../analysis/records"
import { arcsContext } from "../arcs/context"
import { CHAPTER_RECORDS, clean, nodeLine, rows, stateText } from "../chapters/context"
import { readFacts } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { missing } from "../access"

/**
 * O que a IA lê da campanha ao criar personagens (DND-170). `public` e `offered` levam só o que os jogadores já podem saber, e são
 * os únicos blocos entregues às etapas que escrevem texto público. `party` não: ficha na mesa pode ser de alguém que ainda não apareceu. Tudo pode estar vazio: valem então o pedido e os dados previstos.
 */

/** Classe e raça ficam na ficha como menção em HTML. */
export const plainText = (html: string | null | undefined) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()

const SHEET = "sheet.name sheet.class sheet.race sheet.level"
interface SheetLine {
    available?: boolean
    sheet?: { name?: string | null; class?: string | null; race?: string | null; level?: number | null } | null
}
const sheetLine = ({ sheet }: SheetLine) => `${plainText(sheet?.name) || "Sem nome"}: ${[plainText(sheet?.race), plainText(sheet?.class) || "classe não informada", `nível ${sheet?.level ?? 1}`].filter(Boolean).join(", ")}`

export async function readContext(campaignId: string): Promise<PregenContext> {
    const [campaign, plan, state, records, arcs, party, bank] = await Promise.all([
        CampaignModel.findById(campaignId).select("name description defaults characterOptions").lean(),
        CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>(),
        JournalStates.findOne({ campaignId }).lean<JournalStateDoc>(),
        loadRecords(campaignId, null),
        arcsContext(campaignId),
        Characters.find({ campaignId, active: true }).select(SHEET).sort({ _id: 1 }).lean<SheetLine[]>(),
        Pregens.find({ campaignId, active: true }).select(`${SHEET} available`).sort({ _id: 1 }).lean<SheetLine[]>(),
    ])
    if (!campaign) throw missing()
    const content = contentOf(plan)
    const tree = planTree(content)
    const facts = await readFacts(campaignId, content, true)
    const told = new Set((await JournalEntries.distinct("_id", { campaignId, _id: { $in: facts.map((fact) => fact.entryId) }, "visibility.mode": "party" })).map(String))
    const line = (fact: (typeof facts)[number]) => `${fact.label ? `${fact.label} — ` : ""}${fact.title}: ${fact.excerpt}`
    const chapters = tree.childrenOf(null).filter((node) => node.kind === "chapter")
    const { experience } = campaignDefaultsSchema.partial().safeParse(campaign.defaults ?? {}).data ?? {}
    return {
        public: rows([
            `Campanha: ${campaign.name}`,
            campaign.description?.trim() && `Apresentação: ${clean(campaign.description)}`,
            // Entrada só do mestre, ou mostrada a alguns, não é o que o grupo todo sabe.
            ...facts.filter((fact) => told.has(fact.entryId) && !fact.masterOnly).map(line),
            stateText(state?.publication),
        ]),
        story: content.story ? rows([...STORY_PARTS.map((part) => content.story![part] && `${STORY_PART_LABELS[part]}: ${clean(content.story![part])}`), ...content.story.endings.map((ending) => `Desfecho possível — ${ending.title}: ${clean(ending.text)}`)]) : "",
        arcs: rows([...content.arcs.map((arc) => `Arco — ${arc.title}: ${clean(arc.summary)}`), arcs]),
        chapters: rows(
            chapters.flatMap((chapter) => [
                nodeLine(chapter),
                ...chapter.brief.map((block) => `- ${PLAN_SECTION_LABELS[block.section]}${block.title ? ` — ${block.title}` : ""}: ${clean([block.text, ...block.ways.map((way) => way.text)].join(" "))}`),
                ...tree.subtreeOf(chapter.id).slice(1).map((node) => `- ${nodeLine(node)}`),
            ]),
        ),
        happened: rows(facts.map(line)),
        now: state?.dirty ? stateText(state.draft) : stateText(state?.publication),
        records: rows(records.filter((record) => CHAPTER_RECORDS.has(record.kind)).map((record) => `${record.title}${record.entry?.body ? `: ${clean(record.entry.body)}` : ""}`)),
        party: rows(party.map(sheetLine)),
        bank: rows(bank.map(sheetLine)),
        // Com a escolha desligada, o banco inteiro some para os jogadores.
        offered: characterOptionsOf(campaign.characterOptions).pregens ? rows(bank.filter((row) => row.available).map(sheetLine)) : "",
        experience: experience ? GROUP_EXPERIENCE_LABELS[experience] : "",
    }
}

const USES: [keyof PregenContext, string][] = [["story", "História"], ["chapters", "Capítulos e cenas"], ["arcs", "Arcos"], ["records", "Registros do mundo"], ["happened", "O que já aconteceu"], ["party", "Personagens na mesa"], ["bank", "Personagens no banco"], ["experience", "Experiência do grupo"]]
/** O que a tela diz que foi usado. */
export const usesOf = (context: PregenContext) => USES.flatMap(([key, label]) => (context[key].trim() ? [label] : []))

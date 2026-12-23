import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { CHAPTER_LIMITS as L } from "../../chapters/constants"
import type { ScopeInput } from "../../chapters/schema"
import { chapterParts, type ChapterConfig, type ChapterContext, type ChapterScope } from "../../models/chapters"
import { marks, materials } from "../../models/materials"
import { structureItems, structures, structureStages } from "../../models/structure"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { readOutput } from "../../structure/schema"
import type { SourceRef } from "../../structure/types"
import { versionOf } from "../materials/queries"
import { stageId } from "../structure/ai"
import { decidedConflicts, loadBlocks, loadSources } from "../structure/blocks"
import { StageError } from "../structure/job"
import { readInstructions, readPrompt } from "../structure/prompts"
import { factsOf, fitFacts, lanes, masterFacts, share, type Fact, type Reading, type RunStage } from "../structure/reading"
import { houseRulesOf } from "../plan/house-rules"
import { asks, progress, type ChapterJob } from "./job"

/** O trecho dos livros que um capítulo (DND-129) ou uma sessão (DND-130) usa: só ele é lido; do resto, entram os fatos que já foram pagos. */

const sourcesIn = (value: unknown): SourceRef[] => (Array.isArray(value) ? value.flatMap(sourcesIn) : value && typeof value === "object" ? ("materialId" in value && "part" in value ? [value as SourceRef] : Object.values(value).flatMap(sourcesIn)) : [])
type Heading = { level: number; part: number }

/** A seção do livro em que a página está; sem seções conhecidas, as páginas vizinhas. */
export function sectionOf(page: number, headings: readonly Heading[], total: number): { from: number; to: number } {
    const near = { from: Math.max(1, page - 1), to: Math.min(total, page + 1) }
    const at = headings.findLastIndex((row) => row.part <= page)
    const start = headings[at]
    if (!start) return near
    const next = headings.slice(at + 1).find((row) => row.level <= start.level)
    // A página em que a próxima seção começa costuma trazer o fim desta.
    const range = { from: start.part, to: Math.max(page, next?.part ?? total) }
    return range.to - range.from < L.pages ? range : { from: Math.max(start.part, page - 5), to: Math.min(range.to, page + 5) }
}

/** Junta os trechos que se tocam, sem passar do tamanho de um trecho. */
export function joinRanges(ranges: readonly { from: number; to: number }[]): { from: number; to: number }[] {
    const out: { from: number; to: number }[] = []
    for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
        const last = out.at(-1)
        if (last && range.from <= last.to + 1 && Math.max(last.to, range.to) - last.from < L.pages) last.to = Math.max(last.to, range.to)
        else if (!last || range.to > last.to) out.push({ ...range, from: last ? Math.max(range.from, last.to + 1) : range.from })
    }
    return out
}

/** As páginas que o capítulo e os marcos dele citam, ampliadas para a seção. O mestre confere antes de gastar. */
export async function citedScopes(campaignId: string, content: PlanContent, chapterId: string): Promise<ChapterScope[]> {
    const ids = planTree(content).subtreeOf(chapterId).map((node) => node.id)
    const [items, parts] = await Promise.all([structureItems().find({ campaignId, _id: { $in: ids } }).toArray(), chapterParts().find({ campaignId, chapterId, status: { $ne: "rejected" } }).toArray()])
    return scopesFrom(campaignId, [...items, ...parts].flatMap((row) => sourcesIn([row.machine, row.edit])))
}

/** Só as páginas que o previsto para uma sessão cita (DND-130); sem nenhuma, as do capítulo dela. */
export async function sessionScopes(campaignId: string, content: PlanContent, sessionId: string): Promise<ChapterScope[]> {
    const tree = planTree(content)
    const session = tree.byId.get(sessionId)
    if (!session?.parentId) return []
    const ids = [...tree.subtreeOf(sessionId).map((node) => node.id), ...(session.session?.covers ?? []).map((cover) => cover.id)]
    const [items, parts] = await Promise.all([structureItems().find({ campaignId, _id: { $in: ids } }).toArray(), chapterParts().find({ campaignId, _id: { $in: ids }, status: { $ne: "rejected" } }).toArray()])
    const own = await scopesFrom(campaignId, [...items, ...parts].flatMap((row) => sourcesIn([row.machine, row.edit])))
    return own.length ? own : citedScopes(campaignId, content, session.parentId)
}

async function scopesFrom(campaignId: string, cited: readonly SourceRef[]): Promise<ChapterScope[]> {
    const byMaterial = new Map<string, SourceRef[]>()
    for (const source of cited) byMaterial.set(source.materialId, [...(byMaterial.get(source.materialId) ?? []), source])
    const found = await Promise.all(
        [...byMaterial].map(async ([materialId, sources]) => {
            const newest = Math.max(...sources.map((source) => source.version))
            const known = await versionOf({ campaignId }, materialId, newest).catch((error: unknown) => {
                if (error instanceof DomainError && error.status === 404) return null
                throw error
            })
            if (!known) return []
            const { material, doc } = known
            const headings = await marks().find({ version: doc._id, type: { $in: ["chapter", "section"] } }).sort({ order: 1 }).project<Heading>({ level: 1, part: 1 }).toArray()
            const total = Math.max(1, doc.counts.total, doc.total)
            const pages = [...new Set(sources.filter((source) => source.version === newest && source.part <= total).map((source) => source.part))]
            return joinRanges(pages.map((page) => sectionOf(page, headings, total))).map((range) => ({ scope: { materialId: material._id, versionId: doc._id, version: doc.version!, ...range }, cited: pages.filter((page) => page >= range.from && page <= range.to).length }))
        }),
    )
    return found
        .flat()
        .sort((a, b) => b.cited - a.cited)
        .slice(0, L.scopes)
        .map((row) => row.scope)
}

/** O trecho que o mestre escolheu, na versão que ele já tinha usado, na que o capítulo cita ou na atual do material. */
export async function chosenScopes(campaignId: string, input: readonly ScopeInput[], cited: readonly ChapterScope[]): Promise<ChapterScope[]> {
    const own = await materials().find({ campaignId, _id: { $in: input.map((row) => row.materialId) } }, { projection: { current: 1 } }).toArray()
    return Promise.all(
        input.map(async ({ materialId, version, from, to }) => {
            const current = own.find((row) => row._id === materialId)?.current
            const number = version ?? cited.find((row) => row.materialId === materialId)?.version ?? current
            if (!number) throw new DomainError(400, "Um dos materiais escolhidos não está mais na campanha.", "INVALID_REFERENCE")
            const { material, doc } = await versionOf({ campaignId }, materialId, number).catch((error: unknown) => {
                // Trocar de versão em silêncio leria, e cobraria, outro texto nas mesmas páginas.
                throw version && error instanceof DomainError && error.status === 404 ? new DomainError(400, "Uma das fontes da última preparação não está mais na campanha. Escolha o trecho de novo.", "INVALID_REFERENCE") : error
            })
            const total = Math.max(1, doc.counts.total, doc.total)
            if (from > total) throw new DomainError(400, `“${material.title}” tem ${total} ${total === 1 ? "página" : "páginas"}.`, "INVALID_REFERENCE")
            return { materialId: material._id, versionId: doc._id, version: doc.version!, from, to: Math.min(to, total) }
        }),
    )
}

export const scopePages = (scopes: readonly Pick<ChapterScope, "from" | "to">[]) => scopes.reduce((sum, scope) => sum + scope.to - scope.from + 1, 0)
const covers = (scope: ChapterScope, part: number) => part >= scope.from && part <= scope.to
/** As versões que os trechos usam: dois trechos do mesmo livro podem estar em versões diferentes. */
const materialsOf = (scopes: readonly ChapterScope[]) => ({ materials: [...new Map(scopes.map(({ materialId, versionId, version }) => [versionId, { materialId, versionId, version }])).values()] })
export const scopeBlocks = async (campaignId: string, scopes: readonly ChapterScope[]) => {
    const config = materialsOf(scopes)
    const sources = await loadSources(campaignId, config)
    return { sources, ...(await loadBlocks(campaignId, config, sources, (source, part) => scopes.some((scope) => scope.versionId === source.versionId && covers(scope, part)))) }
}

/** Caracteres de fatos: do trecho e do que já foi lido no resto dos materiais. */
const OWN = 90_000

/** Uma preparação com trecho: a de um capítulo ou a de uma sessão. */
export interface ScopedPrep {
    campaignId: string
    config: Pick<ChapterConfig, "scopes" | "freedom">
}

/** Fatos que a estruturação da campanha já pagou, fora do trecho. */
async function paidFacts({ campaignId, config }: ScopedPrep, settings: CampaignStructurerSettings): Promise<{ facts: Fact[]; rules: string; decisions: Reading["context"]["decisions"] }> {
    const structure = await structures().findOne({ _id: campaignId })
    const used = [...new Map([...(structure?.config.materials ?? []), ...materialsOf(config.scopes).materials].map((row) => [row.versionId, row])).values()]
    const [decisions, rules] = await Promise.all([decidedConflicts(campaignId, { materials: used }), houseRulesOf(campaignId)])
    if (!structure) return { facts: [], rules, decisions }
    const sources = await loadSources(campaignId, structure.config)
    const { blocks } = await loadBlocks(campaignId, structure.config, sources)
    const instructions = readInstructions(settings.structurer.instructions)
    const keys = blocks.map((block) => stageId(campaignId, "read", { instructions, prompt: readPrompt(block) }))
    const paid = new Map((await structureStages().find({ _id: { $in: keys } }).toArray()).map((row) => [row._id, readOutput.safeParse(row.output)]))
    // Aqui a versão não conta: a página que o mestre escolheu numa versão vale no lugar da mesma página de outra.
    const within = (materialId: string, part: number) => config.scopes.some((scope) => scope.materialId === materialId && covers(scope, part))
    const facts = blocks.flatMap((block, i) => {
        const output = paid.get(keys[i]!)
        const master = sources.find((source) => source.materialId === block.materialId)?.master ?? false
        return output?.success ? factsOf(block, output.data.facts, master).filter((fact) => !fact.sources.some((source) => within(source.materialId, source.part))) : []
    })
    const chosen = structure.contradictions.map((row) => (structure.swapped.includes(row.id) ? { topic: row.topic, keep: row.dropped.text, drop: row.kept.text } : { topic: row.topic, keep: row.kept.text, drop: row.dropped.text }))
    return { facts, rules, decisions: [...chosen, ...decisions] }
}

const blank = (freedom: Reading["context"]["freedom"], decisions: Reading["context"]["decisions"]) => ({ byCode: new Map(), supported: new Set<string>(), context: { freedom, facts: [], decisions } })

/** Fotografa as fontes no começo da rodada. Renomear um material ou decidir uma divergência depois não muda os pedidos já pagos. */
export async function freezeSources(doc: ScopedPrep, settings: CampaignStructurerSettings, names: readonly string[]): Promise<ChapterContext["sources"]> {
    const [{ sources, blocks, gaps }, paid] = await Promise.all([scopeBlocks(doc.campaignId, doc.config.scopes), paidFacts(doc, settings)])
    const parts = (versionId?: string) => [...new Set(blocks.filter((block) => block.versionId === versionId).flatMap((block) => block.passages.flatMap((passage) => passage.ref?.part ?? [])))]
    // Do resto dos materiais fica só o que fala do que está sendo preparado.
    const near = new Set(share({ ...blank(doc.config.freedom, paid.decisions), facts: paid.facts }, new Set(), names).facts)
    return { ...paid, facts: paid.facts.filter((fact) => near.has(fact)), materials: sources.map((source) => ({ ...source, parts: parts(source.versionId) })), gaps }
}

/** Lê o trecho do capítulo e junta o que se sabe do resto que interessa a ele. */
export function read(job: ChapterJob) {
    const { config, context } = job.doc
    const { chapter, story, sources } = context!
    return readScope({
        prep: job.doc,
        sources,
        texts: [[config.guidance, "orientação do mestre"], [chapter.summary, "resumo do capítulo"], [sources.rules, "regra da casa"]],
        blank: !config.guidance && !chapter.summary && !story,
        settings: job.settings,
        run: asks(job),
        progress: (done, total) => progress(job, "scope", done, total),
    })
}

interface ScopeReading {
    prep: ScopedPrep
    sources: ChapterContext["sources"]
    /** O que o mestre escreveu, com o nome de cada texto. */
    texts: readonly (readonly [text: string, label: string])[]
    /** Além do trecho, não há nada de que partir. */
    blank: boolean
    settings: CampaignStructurerSettings
    run: RunStage<"scope">
    progress: (done: number, total: number) => Promise<void>
}
export async function readScope({ prep: { campaignId, config }, sources, texts, blank: bare, settings, run, progress }: ScopeReading): Promise<{ reading: Reading; gaps: { materialId: string; parts: number }[]; trimmed: number }> {
    const pages = new Map(sources.materials.map((source) => [source.versionId ?? source.materialId, new Set(source.parts)]))
    const { blocks, gaps } = await loadBlocks(campaignId, materialsOf(config.scopes), sources.materials, (source, part) => Boolean(pages.get(source.versionId ?? source.materialId)?.has(part)))
    if (!blocks.length && bare) throw new StageError("empty", true)
    let done = 0
    await progress(0, Math.max(1, blocks.length))
    const instructions = readInstructions(settings.structurer.instructions)
    const found = await lanes(blocks, settings.concurrency, async (block) => {
        const output = await run("scope", readOutput, { instructions, prompt: readPrompt(block) })
        await progress(++done, blocks.length)
        return factsOf(block, output.facts, sources.materials.find((source) => source.materialId === block.materialId)?.master ?? false)
    })
    const own: Fact[] = []
    for (const [text, label] of texts) own.push(...masterFacts(text, label, own.length))
    const { kept, trimmed } = fitFacts(found, OWN)
    const near = [...own, ...found.flat().filter((fact) => kept.has(fact))]
    const base = blank(config.freedom, sources.decisions)
    const facts = [...near, ...sources.facts].map((fact, i): Fact => (fact.code ? fact : { ...fact, code: `E${i - own.length + 1}` }))
    // O que faltava ler no começo da rodada continua faltando nela, e uma versão excluída depois também conta.
    const missing = new Map([...gaps, ...sources.gaps].map((gap) => [gap.materialId, gap]))
    return { reading: { ...base, facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), context: { ...base.context, facts } }, gaps: [...missing.values()], trimmed }
}

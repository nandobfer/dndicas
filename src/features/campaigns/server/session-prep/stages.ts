import { randomUUID } from "node:crypto"
import { CHAPTER_PACE_LABELS } from "../../chapters/constants"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import type { PrepContext, SessionPrepDoc } from "../../models/session-prep"
import { PLAN_LIMITS } from "../../plan/constants"
import { ALOUD_BLOCKS, PREP_BLOCK_LABELS, PREP_LIMITS as L, SCENE_TYPE_LABELS, isTextBlock, type TextBlockKind } from "../../session-prep/constants"
import { deepened } from "../../session-prep/merge"
import { clueWaysOutput, frameOutput, recapOutput, rewriteOutput, sceneOutlineMoreOutput, sceneOutlineOutput, sceneOutput, type AiProse, type ClueOutline, type PrepContent, type RewriteInput, type SceneOutput } from "../../session-prep/schema"
import { joinOutline, readyScene, settleScenes, type ProposedScene } from "../../session-prep/scenes"
import { timeText } from "../../session-prep/timing"
import { emptyBlock, independentRoutes, isBlank, type BlockDraft, type PrepBlock } from "../../session-prep/types"
import { STRUCTURE_LIMITS } from "../../structure/constants"
import { plainRefs, refBook, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import type { AiSegment } from "../../structure/schema"
import { join, type Context } from "../structure/prompts"
import { contextRoom, digested, factsFor, fitTexts, outlineRoom } from "../chapters/fit"
import { readScope } from "../chapters/scope"
import { continued, textPages } from "../chapters/stages"
import { withoutJournalLinks } from "../journal/markdown"
import { StageError } from "../structure/job"
import { slices } from "../structure/blocks"
import { complete, divide, inSlices, partition } from "../structure/split"
import { behind, condenser, gather, lanes, listFor, listRoom, mentionedIn, overview, plain, shorten, writer, writeStage, type Fact, type Reading } from "../structure/reading"
import { loadPrepBlocks } from "./blocks"
import { blockLine } from "./context"
import { aloudBook, blockWriter, clueDraft, codeIn, encounterDraft, joinClues, loadNames, namesIn, npcDraft, rewardDraft, splitClue, wayOf, type Names, type Place } from "./drafts"
import { asks, progress, type PrepJob } from "./job"
import type { z } from "zod"
import { coverTime, oneShotFrame, oneShotOutline, oneShotOutlinePart, outlinePart, sessionTable } from "./one-shot"
import { clueWaysInstructions, clueWaysPrompt, frameInstructions, framePrompt, outlineInstructions, outlinePrompt, recapInstructions, recapPrompt, rewriteInstructions, rewritePrompt, sceneInstructions, scenePrompt, type RewriteShape } from "./prompts"

/** Etapas da preparação de uma sessão (DND-130): do trecho das fontes às cenas escritas. Nada é gravado aqui. */

export interface Generated {
    scenes: ProposedScene[]
    drafts: BlockDraft[]
    gaps: SessionPrepDoc["gaps"]
    /** Só contagens, para acompanhar o uso das fontes. */
    counts: Record<string, number>
}
export type Rewritten = { type: "scene"; id: string; drafts: BlockDraft[] } | { type: "block"; id: string; /** O trecho e o que não coube nele, na ordem. */ drafts: BlockDraft[]; mode: RewriteInput["mode"] }

/** Tudo o que uma sessão pode citar com página própria. */
const ENTITIES = ["npc", "character", "location", "faction", "item", "quest", "clue", "secret", "encounter"] as const satisfies readonly RefKind[]
const place = (id: string, kind: RefKind, title: string): RefTarget => ({ id, kind, title, href: null })
const recordTargets = (context: PrepContext) => context.records.map((record): RefTarget => ({ id: record.entryId ?? record.id, kind: record.kind as RefKind, title: record.title, href: record.entryId ? entryLink(record.kind as JournalEntryKind, record.entryId) : null }))
const rolesOf = (context: PrepContext) => new Map(context.records.map((record) => [record.entryId ?? record.id, record.role]))
const factCodes = (rows: readonly string[]) => new Set(rows.map((code) => code.trim().toUpperCase()))
const text = (content: string) => withoutJournalLinks(content)

/** Fatos que os jogadores ainda não conhecem: nada lido em voz alta sai deles. */
const PRIVATE = "só o mestre sabe"
const byRow = (value: string) => value.replace(/\n+/g, "\n\n")
/** O que a campanha já viveu e planejou antes desta sessão. */
const livedTexts = ({ told, secret, now, draft, before }: PrepContext) =>
    [
        [byRow(told), "diário"],
        [now, "situação atual"],
        [byRow(secret), PRIVATE],
        [draft, PRIVATE],
        [byRow(before), "plano das sessões anteriores"],
    ] as const

/** Lê o trecho da sessão e junta o que se sabe do resto que interessa a ela. */
const read = (job: PrepJob) => {
    const { config, context } = job.doc
    const { session, story, sources, houseRules, covers, master, chapterBrief, characters } = context!
    const lived = livedTexts(context!)
    // A ficha dos personagens conta como ponto de partida, mas o texto dela só chega às oportunidades (`frame`).
    return readScope({
        prep: job.doc,
        sources,
        texts: [[config.guidance, "orientação do mestre"], [session.summary, "resumo da sessão"], [session.chapterSummary, "resumo do capítulo"], [covers.map((row) => `${row.label} — ${row.title}: ${row.text}`).join("\n\n"), "previsto no plano"], [master, "roteiro do mestre"], [houseRules, "regra da casa"],
            // Sem páginas dos materiais, a fonte é a própria campanha, e o modo Fiel precisa poder citá-la.
            ...(config.scopes.length ? [] : lived)],
        blank: ![config.guidance, session.summary, session.chapterSummary, chapterBrief, master, story, houseRules, ...lived.map(([value]) => value), ...characters.map((row) => row.text)].some((value) => value.trim()) && !covers.length && !context!.scenes.length,
        settings: job.settings,
        budget: job.doc.budget!,
        run: asks(job),
        progress: (done, total) => progress(job, "scope", done, total),
    })
}

/** Os textos da campanha que um pedido leva, no espaço reservado a eles. Cada um é resumido sozinho: o que o grupo sabe não se mistura com o que só o mestre sabe. */
export const TEXTS = ["told", "secret", "now", "draft", "master", "chapterBrief", "story", "arcs", "before", "after", "sheets"] as const satisfies readonly (keyof PrepContext)[]
type WriteStage = "outline" | "scene" | "frame"
/** O que todos os pedidos da rodada repetem, resumido uma vez só se não couber. */
interface Desk {
    context: PrepContext
    reading: Reading
    /** A lista de nomes, com os papéis enquanto couberem. */
    names: (book: RefBook, ...texts: string[]) => string
}
async function settleDesk(job: PrepJob, stage: WriteStage): Promise<Desk & { gaps: Generated["gaps"] }> {
    const { reading: found, gaps } = await read(job)
    const ask = condenser(asks(job), stage)
    const own: Reading = { ...found, apart: (row) => (row.label === PRIVATE ? PRIVATE : "") }
    const context = await fitTexts(own, ask, job.doc.context!, TEXTS, contextRoom(own.budget))
    const roles = rolesOf(context)
    return { context, reading: digested(own, ask), gaps, names: (book, ...texts) => listFor(book, roles, listRoom(own.budget), mentionedIn(...texts, ...TEXTS.map((key) => context[key] ?? ""))) }
}
const outlineFor = (job: PrepJob, { reading }: Desk, stage: WriteStage, rows: string) => shorten(reading, condenser(asks(job), stage), rows, outlineRoom(reading.budget))

/**
 * `<previsto>`. Na one-shot só o texto é resumido: o tempo e a prioridade que o mestre revisou vão sempre como estão (DND-169).
 * `check` lança se um texto deste tamanho não couber no pedido, antes de pagar o resumo: quem pede divide a lista.
 */
async function plannedFor(job: PrepJob, desk: Desk, book: RefBook, covers: readonly PrepContext["covers"][number][], check: (planned: string) => Promise<unknown>): Promise<string> {
    const { place } = desk.context
    const room = outlineRoom(desk.reading.budget)
    const heads = covers.map((row) => `${book.codeOf(row.id)} | ${row.label} | ${row.title} | ${coverTime(row)}`)
    const whole = covers.map((row, i) => `${heads[i]}${row.text}`).join("\n")
    if (!place || whole.length <= room) return outlineFor(job, desk, "outline", whole)
    const fixed = heads.map((head) => head.replace(/ \| $/, "")).join("\n")
    const texts = covers.flatMap((row) => (row.text ? [`${book.codeOf(row.id)} ${row.title}: ${row.text}`] : [])).join("\n")
    const withTexts = (short: string) => (texts ? `${fixed}\n\nResumo dos textos:\n${short}` : fixed)
    const space = Math.max(room / 2, room - fixed.length)
    await check(withTexts(" ".repeat(Math.min(texts.length, space))))
    return withTexts(await shorten(desk.reading, condenser(asks(job), "outline"), texts, space))
}

/* ------------------------------------------------------------------ uma cena */

interface SceneSetup {
    id: string
    title: string
    /** O que está em jogo, sem links. */
    summary: string
    pace: { type: Extract<PrepContent, { kind: "pace" }>["type"]; required: boolean; minutes: number | null }
    cites: string[]
}
const sceneRow = (scene: SceneSetup, code: string) => `${code} | ${scene.title} | ${SCENE_TYPE_LABELS[scene.pace.type]} | ${scene.pace.required ? "obrigatória" : "opcional"}${scene.pace.minutes ? ` | ${scene.pace.minutes} min` : ""} | ${scene.summary}`
const outlineOf = (scenes: readonly SceneSetup[]) => scenes.map((scene, i) => sceneRow(scene, `S${i + 1}`)).join("\n")
const sceneTargets = (scenes: readonly SceneSetup[]) => scenes.map((scene) => place(scene.id, "scene", scene.title))

const SCENE_FIELDS = Object.keys(sceneOutput.shape) as (keyof SceneOutput)[]
/** `whole`: ao refazer, a cena leva também o resto do trecho das fontes, resumido se não couber. */
async function askScene(job: PrepJob, { context, reading, names: listOf }: Desk, scenes: readonly SceneSetup[], outline: string, scene: SceneSetup, clues: string, guidance: string, whole = false): Promise<{ scene: SceneSetup; book: RefBook; output: SceneOutput }> {
    const own = context.blocks.filter((block) => block.sceneId === scene.id)
    const updatable = own.filter((block) => !block.out && !isTextBlock(block.kind) && block.title)
    const book = refBook([...recordTargets(context), ...sceneTargets(scenes), ...updatable.map((block) => place(block.id, "block", block.title))])
    const names = [scene.title, ...book.rows.filter(({ target }) => target.href && nameKey(scene.summary).includes(nameKey(target.title))).map(({ target }) => target.title)]
    const { freedom } = job.doc.config
    const instructions = sceneInstructions(job.settings.structurer.instructions, freedom)
    const input = {
        list: listOf(book, outline, scene.summary, clues, guidance),
        outline,
        scene: sceneRow(scene, book.codeOf(scene.id)!),
        clues,
        existing: updatable.map((block) => `${book.codeOf(block.id)} | ${PREP_BLOCK_LABELS[block.kind]} | ${block.title}`).join("\n"),
        out: own.filter((block) => block.out && block.title).map((block) => `${PREP_BLOCK_LABELS[block.kind]} — ${block.title}`),
        guidance,
    }
    const facts = await factsFor(reading, instructions, (facts) => scenePrompt(context, facts, input), (room) => gather(reading, condenser(asks(job), "scene"), { codes: factCodes(scene.cites), names, also: () => whole }, room), reading.budget.share)
    const output = await inSlices<SceneOutput, Context["facts"][number]>(SCENE_FIELDS, {
        facts: facts.facts,
        total: reading.budget.total,
        request: (rows, slice) => ({ instructions, prompt: scenePrompt(context, { ...facts, facts: rows }, { ...input, ...slice }) }),
        send: (request) => writeStage(asks(job), reading, book, "scene", sceneOutput, request),
    })
    return { scene, book, output }
}

const proseDraft = (reading: Reading, book: RefBook, kind: Exclude<TextBlockKind, "pace">, sceneId: string | null, { title, text: rows }: AiProse): BlockDraft[] => {
    const aloud = ALOUD_BLOCKS.has(kind)
    const out = blockWriter(reading, aloud ? aloudBook(book) : book)
    const told = aloud ? rows.filter((row) => !row.cites.some((code) => reading.byCode.get(code.trim().toUpperCase())?.label === PRIVATE)) : rows
    return out.done({ kind, title: plainRefs(title, book).slice(0, L.title), text: out.text(told) }, sceneId)
}
const untitled = (rows: readonly AiSegment[]): AiProse => ({ title: "", text: [...rows] })
const written = (drafts: readonly BlockDraft[]) => drafts.filter((draft) => !isBlank(draft.content))

function sceneDrafts(reading: Reading, names: Names, { scene, book, output }: Awaited<ReturnType<typeof askScene>>): BlockDraft[] {
    const at: Place = { reading, book, names, sceneId: scene.id }
    const pace = blockWriter(reading, book)
    return written([
        ...proseDraft(reading, book, "aloud", scene.id, untitled(output.aloud)),
        ...proseDraft(reading, book, "development", scene.id, untitled(output.development)),
        ...output.npcs.flatMap((row) => npcDraft(at, row)),
        ...output.clues.flatMap((row) => clueDraft(at, row)),
        ...output.encounters.flatMap((row) => encounterDraft(at, row)),
        ...output.rewards.flatMap((row) => rewardDraft(at, row)),
        ...pace.done({ kind: "pace", title: "", text: pace.text(output.pace), ...scene.pace }, scene.id),
        ...output.alternatives.flatMap((row) => proseDraft(reading, book, "alternative", scene.id, row)),
        ...proseDraft(reading, book, "notes", scene.id, untitled(output.notes)),
    ])
}

/* ------------------------------------------------------------------ pistas */

const clueIn = (draft: BlockDraft) => (draft.content.kind === "clue" ? draft.content : null)

/** Uma pista importante com um só caminho pede outros; se nem assim houver, o mestre é avisado. */
async function routeClues(job: PrepJob, desk: Desk, scenes: readonly SceneSetup[], outline: string, drafts: BlockDraft[]): Promise<BlockDraft[]> {
    const { context, reading } = desk
    const alone = (draft: BlockDraft) => Boolean(clueIn(draft)?.important) && independentRoutes(clueIn(draft)!.ways) < L.routes
    const wanted = drafts.filter(alone)
    if (wanted.length) {
        const ids = new Map(wanted.map((draft) => [randomUUID() as string, draft]))
        const book = refBook([...recordTargets(context), ...sceneTargets(scenes), ...[...ids].map(([id, draft]) => place(id, "block", draft.content.title))])
        // Aqui basta saber do que a pista trata: o texto inteiro e as origens dele continuam no rascunho.
        const rowOf = async ([id, draft]: [string, BlockDraft]) => {
            const { title, truth, reveals, ways } = clueIn(draft)!
            const short = await fitTexts(reading, condenser(asks(job), "scene"), { about: text(truth || reveals), ways: ways.map((way) => text(way.text)).join(" / ") }, ["about", "ways"], outlineRoom(reading.budget))
            return `${book.codeOf(id)} | ${title} | ${short.about} | já existe: ${short.ways || "nada"}`
        }
        const instructions = clueWaysInstructions(job.settings.structurer.instructions, job.doc.config.freedom)
        const answers = await lanes(partition([...ids], () => 0, 1, L.clues), reading.width, (group) =>
            divide(group, async (part, divisible) => {
                const rows = await lanes(part, 1, rowOf)
                const input = { list: desk.names(book, outline, ...rows), outline, wanted: rows }
                const facts = await factsFor(reading, instructions, (facts) => clueWaysPrompt(context, facts, input), (room) => gather(reading, condenser(asks(job), "scene"), { names: part.map(([, draft]) => draft.content.title) }, room), reading.budget.share)
                return writeStage(asks(job), reading, book, "scene", clueWaysOutput, { instructions, prompt: clueWaysPrompt(context, facts, input), divisible })
            }),
        )
        const clues = answers.flat().flatMap((answer) => answer.clues)
        for (const row of clues) {
            const draft = ids.get(book.get(codeIn(row.code))?.id ?? "")
            const clue = draft && clueIn(draft)
            if (!draft || !clue) continue
            const out = blockWriter(reading, book)
            // A pista que espera a escolha do mestre está numa cena provisória: o caminho que não diz a cena não herda essa.
            const home = draft.alerts.includes("scene") ? null : draft.sceneId
            const sceneOf = (code: string | null) => {
                const target = code ? book.get(codeIn(code)) : undefined
                return target?.kind === "scene" ? target.id : home
            }
            clue.ways = [...clue.ways, ...row.ways.flatMap((way) => wayOf(out, book, way, sceneOf(way.scene)))]
            draft.trace.push(...out.trace)
            draft.alerts = [...new Set([...draft.alerts, ...out.warnings()])]
        }
    }
    for (const draft of drafts) if (alone(draft)) draft.alerts = [...draft.alerts, "single"]
    return drafts.flatMap(splitClue)
}

/* ------------------------------------------------------------------ começo e fim */

/** A recapitulação só conhece o que o grupo todo lê: nem os registros nem o resto do contexto chegam a este pedido. */
async function recap(job: PrepJob, now?: { current: string; guidance: string }): Promise<BlockDraft[]> {
    const { told, party } = job.doc.context!
    const facts = told.split("\n").filter((row) => row.trim()).flatMap((row) => slices(row, STRUCTURE_LIMITS.segment).map((piece) => piece.text.trim())).map((row, i): Fact => ({ code: `D${i + 1}`, kind: "event", name: "", text: row, label: "diário", key: nameKey(row), evidence: row, origin: "master", sources: [] }))
    if (!facts.length) return []
    const { freedom } = job.doc.config
    const reading: Reading = { facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), supported: new Set(), context: { freedom, facts, decisions: [] }, budget: job.doc.budget!, width: job.settings.concurrency }
    const book = refBook([])
    const instructions = recapInstructions(job.settings.structurer.instructions, freedom)
    const lived = await factsFor(reading, instructions, (facts) => recapPrompt(facts, party, now), (room) => overview(reading, condenser(asks(job), "frame"), room))
    const output = await writeStage(asks(job), reading, book, "frame", recapOutput, { instructions, prompt: recapPrompt(lived, party, now) })
    // O que não aponta para um acontecimento que o grupo conhece não é recapitulação.
    return written(proseDraft(reading, book, "recap", null, untitled(output.recap.filter((row) => !row.invented && row.cites.some((code) => reading.byCode.has(code.trim().toUpperCase()))))))
}

const outlineText = (scenes: readonly SceneSetup[], drafts: readonly Pick<PrepBlock, "content" | "sceneId">[]) =>
    scenes.map((scene, i) => [sceneRow(scene, `S${i + 1}`), ...drafts.filter((draft) => draft.sceneId === scene.id && draft.content.kind !== "aloud").map((draft) => `- ${blockLine(draft)}`)].join("\n")).join("\n")

type FrameOutput = z.infer<typeof frameOutput>
const FRAME_FIELDS = Object.keys(frameOutput.shape) as (keyof FrameOutput)[]
async function frame(job: PrepJob, desk: Desk, scenes: readonly SceneSetup[], drafts: readonly BlockDraft[]): Promise<BlockDraft[]> {
    const { context, reading } = desk
    const ask = condenser(asks(job), "frame")
    const characters = context.characters.map((row) => place(row.id, "character", row.name))
    const book = refBook([...characters, ...recordTargets(context).filter((target) => target.kind !== "character"), ...sceneTargets(scenes)])
    const told = await fitTexts(reading, ask, Object.fromEntries(context.characters.map((row) => [row.id, row.text])), context.characters.map((row) => row.id), outlineRoom(reading.budget))
    const rows = context.characters.map((row) => `${book.codeOf(row.id)} | ${row.name}${row.low ? " | pouco presente" : ""}${told[row.id] ? `\n${told[row.id]}` : ""}`)
    const [own, freedom] = [job.settings.structurer.instructions, job.doc.config.freedom]
    const instructions = context.place ? oneShotFrame(own, freedom, context.place.last) : frameInstructions(own, freedom)
    const outline = await outlineFor(job, desk, "frame", outlineText(scenes, drafts))
    const input = {
        list: desk.names(book, outline, ...rows),
        outline,
        characters: rows.join("\n"),
        out: context.blocks.filter((block) => !block.sceneId && block.out && block.title).map((block) => `${PREP_BLOCK_LABELS[block.kind]} — ${block.title}`),
        guidance: job.doc.config.guidance,
    }
    const about = { names: [context.session.title, ...context.characters.map((row) => row.name)] }
    const facts = await factsFor(reading, instructions, (facts) => placed(job, framePrompt(context, facts, input)), (room) => gather(reading, ask, about, room), reading.budget.share)
    const output = await inSlices<FrameOutput, Context["facts"][number]>(FRAME_FIELDS, {
        facts: facts.facts,
        total: reading.budget.total,
        request: (rows, slice) => ({ instructions, prompt: placed(job, framePrompt(context, { ...facts, facts: rows }, { ...input, ...slice })) }),
        send: (request) => writeStage(asks(job), reading, book, "frame", frameOutput, request),
    })
    const session = (kind: Parameters<typeof proseDraft>[2], row: AiProse, sceneId: string | null = null) => proseDraft(reading, book, kind, sceneId, row)
    const spotlights = output.spotlights.flatMap((row) => {
        const who = book.get(codeIn(row.character))
        if (who?.kind !== "character") return []
        const scene = row.scene ? book.get(codeIn(row.scene)) : undefined
        return session("spotlight", { title: who.title, text: row.text }, scene?.kind === "scene" ? scene.id : null)
    })
    return written([...session("resume", untitled(output.resume)), ...session("opening", untitled(output.opening)), ...session("notes", untitled(output.notes)), ...spotlights, ...output.endings.flatMap((row) => session("ending", row)), ...output.hooks.flatMap((row) => session("hook", row))])
}

/* ------------------------------------------------------------------ a sessão inteira */

/** Na one-shot, a duração que o mestre não disse continua desconhecida: nenhuma noite comum entra no lugar. */
const timeOf = ({ minutes, pace }: SessionPrepDoc["config"], oneShot: boolean) => `${minutes ? timeText(minutes) : oneShot ? "duração não informada, não presuma nenhuma" : "duração não informada; pense em uma noite comum de 3 a 4 h"}, ritmo ${CHAPTER_PACE_LABELS[pace].toLowerCase()}.`

/** O lugar desta sessão na one-shot, na frente do pedido. Na convencional, ele sai igual ao que era (DND-169). */
const placed = ({ doc: { context, config } }: PrepJob, prompt: string) => (context?.place ? join(sessionTable(context.place, config.minutes), prompt) : prompt)

type Outline = z.infer<typeof sceneOutlineMoreOutput>
type OutlineScene = Outline["scenes"][number] & { id: string; claimed: string | null }
/** A mesma pista em duas partes do previsto é uma só. Os trechos seguem todos: a mesma frase pode vir de páginas diferentes, e quem escreve a pista junta as origens. */
function joinClueRows(before: readonly ClueOutline[], rows: readonly ClueOutline[]): ClueOutline[] {
    const out = [...before]
    for (const row of rows) {
        const at = before.findIndex((old) => nameKey(old.title) === nameKey(row.title))
        const old = out[at]
        if (!old) out.push(row)
        else out[at] = { ...old, important: old.important || row.important, scenes: [...new Set([...old.scenes, ...row.scenes])], truth: [...old.truth, ...row.truth] }
    }
    return out
}
export async function prepare(job: PrepJob): Promise<Generated> {
    const { doc, settings } = job
    const { config } = doc
    const desk = await settleDesk(job, "outline")
    const { context, reading, gaps } = desk

    /* cenas e pistas */
    await progress(job, "outline", 0, 1)
    const targets = [...recordTargets(context), ...context.covers.map((row) => place(row.id, "situation", row.title)), ...context.scenes.map((scene) => place(scene.id, "scene", scene.title))]
    let book = refBook(targets)
    const present = new Set(context.scenes.map((scene) => scene.id))
    const existing = await outlineFor(job, desk, "outline", context.scenes.map((scene) => `${book.codeOf(scene.id)} | ${scene.title}${scene.mine ? " | do mestre" : ""}${scene.summary ? ` | ${scene.summary}` : ""}`).join("\n"))
    const told: { scenes: OutlineScene[]; clues: ClueOutline[] } = { scenes: [], clues: [] }
    /** Na ordem em que vieram: o código de uma cena é o mesmo nos pedidos seguintes. */
    const born: RefTarget[] = []
    let seen = 0
    /** Um pedido de cenas, para todo o previsto ou, na one-shot, para a parte dele que couber. */
    const outlineScenes = async (covers: readonly PrepContext["covers"][number][]) => {
        const partial = covers.length < context.covers.length
        const now = (book = refBook([...targets, ...born]))
        const instructions = (partial ? oneShotOutlinePart : context.place ? oneShotOutline : outlineInstructions)(settings.structurer.instructions, config.freedom)
        const part = partial && outlinePart({
            from: seen,
            count: covers.length,
            of: context.covers.length,
            required: told.scenes.reduce((sum, scene) => sum + (scene.required ? scene.minutes : 0), 0),
            scenes: told.scenes.map((scene) => `${now.codeOf(scene.id)} | ${scene.title} | ${SCENE_TYPE_LABELS[scene.type]} | ${scene.required ? "obrigatória" : "opcional"} | ${scene.minutes} min`),
            clues: told.clues.map((clue) => plainRefs(clue.title, now)),
            room: outlineRoom(reading.budget),
        })
        // Em partes, o código e o nome já vão em <previsto> e em <cenas_prontas>: a lista não os repete.
        const apart = new Set([...context.covers, ...born].map((row) => row.id))
        const listed = partial ? { ...now, rows: now.rows.filter(({ target }) => !apart.has(target.id)) } : now
        const inputOf = (planned: string) => ({
            list: desk.names(listed, planned, existing, config.guidance, ...reading.facts.map((fact) => fact.text)),
            planned,
            existing,
            // A cena que a IA escreveu e não está mais na sessão foi tirada pelo mestre.
            out: doc.wrote.filter((row) => !present.has(row.id)).map((row) => row.title),
            time: timeOf(config, !!context.place),
            guidance: config.guidance,
        })
        const promptOf = (...args: Parameters<typeof outlinePrompt>) => placed(job, join(part, outlinePrompt(...args)))
        const factsWith = (input: ReturnType<typeof inputOf>, pick: (room: number) => Promise<Context>) => factsFor(reading, instructions, (facts) => promptOf(context, facts, input), pick)
        const input = inputOf(await plannedFor(job, desk, now, covers, (planned) => factsWith(inputOf(planned), async () => reading.context)))
        const whole = await factsWith(input, (room) => overview(reading, condenser(asks(job), "outline"), room))
        const { value } = await complete<Outline>(
            (earlier, known) =>
                inSlices<Outline, Context["facts"][number]>(["scenes", "clues"], {
                    facts: whole.facts,
                    total: reading.budget.total,
                    earlier,
                    known,
                    request: (rows, slice) => ({ instructions, prompt: promptOf(context, { ...whole, facts: rows }, { ...input, ...slice }) }),
                    send: (request, { done }) => writeStage(asks(job), reading, now, "outline", done.length ? sceneOutlineMoreOutput : sceneOutlineOutput, request),
                }),
            [{ key: "clues", max: L.clues }],
        )
        const sceneIn = (code: string | null) => {
            const target = code ? now.get(codeIn(code)) : undefined
            return target?.kind === "scene" ? target.id : null
        }
        const used = new Set(told.scenes.map((scene) => scene.id))
        const rows = value.scenes.map((row) => {
            const claimed = sceneIn(row.is)
            const id = claimed && !used.has(claimed) ? claimed : randomUUID()
            used.add(id)
            return { ...row, id, claimed, title: plainRefs(row.title, now).slice(0, PLAN_LIMITS.title), after: nameKey(row.after ?? "") === "inicio" ? "first" : sceneIn(row.after) }
        })
        const before = told.scenes
        told.scenes = joinOutline<OutlineScene>(before, rows)
        const kept = new Set(told.scenes.map((scene) => scene.id))
        born.push(...rows.filter((row) => kept.has(row.id) && !present.has(row.id)).map((row) => place(row.id, "scene", row.title)))
        // Pelo título, a pista fala de uma cena desta resposta; as prontas têm código. Com duas de mesmo nome, ninguém escolhe aqui: o título segue como veio.
        const landed = rows.map((row) => ({ title: row.title, id: readyScene(before, row)?.id ?? row.id }))
        const ready = [...before, ...context.scenes.filter((scene) => !before.some((row) => row.id === scene.id))]
        const sceneOf = (name: string) => {
            const same = (list: readonly { id: string; title: string }[]) => new Set(list.filter((row) => nameKey(row.title) === nameKey(plainRefs(name, now))).map((row) => row.id))
            const own = same(landed)
            const [id, ...tied] = own.size ? own : same(ready)
            return id && !tied.length && kept.has(id) ? id : name
        }
        told.clues = joinClueRows(told.clues, context.place ? value.clues.map((clue) => ({ ...clue, scenes: clue.scenes.map((name) => (sceneIn(name) ? name : sceneOf(name))) })) : value.clues)
        seen += covers.length
    }
    if (context.place) await divide(context.covers, outlineScenes)
    else await outlineScenes(context.covers)
    const settled = settleScenes(context.scenes, told.scenes, randomUUID)
    /** O id que cada cena da lista ganhou no plano. */
    const settledIds = new Map(settled.flatMap(({ id, row }) => (row ? [[row.id, id] as const] : [])))
    const known = new Map(context.scenes.map((scene) => [scene.id, scene]))
    /** O resumo que passa do que o plano aceita continua nas anotações da cena. */
    const more: BlockDraft[] = []
    const scenes = settled.map(({ id, row }): ProposedScene & SceneSetup => {
        const before = known.get(id)
        const pace = { type: "exploration" as const, required: true, minutes: null }
        if (!row) return { id, title: before!.title, summary: before!.summary, involved: [], kept: true, pace: before!.pace ?? pace, cites: [] }
        const write = writer(reading, book)
        const [summary = [], ...rest] = textPages(write.segments(row.summary), PLAN_LIMITS.text)
        more.push(...rest.map((page, i): BlockDraft => ({ is: null, sceneId: id, content: { kind: "notes", title: continued("Resumo da cena", L.title, i + 1), text: page.map((segment) => segment.text).join("\n\n") }, trace: page.map((segment) => ({ ...segment, field: "text" })), alerts: [] })))
        return {
            id,
            title: row.title,
            summary: summary.map((segment) => segment.text).join("\n\n"),
            involved: write.refs(row.involved, ENTITIES, STRUCTURE_LIMITS.involved).filter((entry) => /^[a-f0-9]{24}$/.test(entry)),
            kept: false,
            pace: { type: row.type, required: row.required, minutes: row.minutes },
            cites: row.summary.flatMap((segment) => segment.cites),
        }
    })
    // Nos pedidos seguintes os códigos são outros: o resumo vai sem links.
    const setups: SceneSetup[] = scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: text(scene.summary), pace: scene.pace, cites: scene.cites }))
    /** As cenas de uma pista. `tied`: na one-shot, as que têm o mesmo título que ela diz, sem como saber qual é. */
    const scenesFor = (clue: ClueOutline) => {
        const [sure, tied]: [string[], string[]] = [[], []]
        for (const name of clue.scenes) {
            const target = book.get(codeIn(name))
            const id = settledIds.get(name) ?? (target?.kind === "scene" ? (settledIds.get(target.id) ?? target.id) : null)
            const same = id ? [id] : setups.filter((scene) => nameKey(scene.title) === nameKey(plainRefs(name, book))).map((scene) => scene.id)
            if (context.place && same.length > 1) tied.push(...same)
            else sure.push(...same.slice(-1))
        }
        return { sure, tied }
    }
    /** Para ler, a frase que veio de mais de uma parte aparece uma vez. */
    const truthOf = ({ truth }: ClueOutline) => (context.place ? [...new Set(truth.map((piece) => plain(reading, book, [piece])))].filter(Boolean).join(" ") : plain(reading, book, truth))
    const titleOf = (clue: ClueOutline) => plainRefs(clue.title, book).slice(0, L.title)
    const cluesIn = (sceneId: string) => told.clues.filter((clue) => scenesFor(clue).sure.includes(sceneId)).map((clue) => `- ${titleOf(clue)}${clue.important ? " (importante)" : ""}: ${truthOf(clue)}`).join("\n")

    /* cada cena */
    let done = 0
    const outline = await outlineFor(job, desk, "scene", outlineOf(setups))
    await progress(job, "scene", 0, setups.length)
    const answers = await lanes(setups, settings.concurrency, async (scene) => {
        const answer = await askScene(job, desk, setups, outline, scene, await outlineFor(job, desk, "scene", cluesIn(scene.id)), config.guidance)
        await progress(job, "scene", ++done, setups.length)
        return answer
    })
    const names = await loadNames(job.doc.campaignId, context, reading, answers.flatMap(({ output }) => namesIn(output)))
    const found = joinClues(answers.flatMap((answer) => joinClues(sceneDrafts(reading, names, answer))))
    const important = new Set(told.clues.filter((clue) => clue.important).map((clue) => nameKey(titleOf(clue))))
    for (const draft of found) if (draft.content.kind === "clue" && important.has(nameKey(draft.content.title))) draft.content.important = true
    // Uma pista importante que nenhuma cena escreveu não some: fica com a verdade e sem caminho. Nem a que não se sabe de que cena é: o mestre escolhe.
    const lost: BlockDraft[] = []
    for (const clue of told.clues) {
        const { sure, tied } = scenesFor(clue)
        const asked: BlockDraft["alerts"] = tied.length ? ["scene"] : []
        const already = found.filter((draft) => draft.content.kind === "clue" && nameKey(draft.content.title) === nameKey(titleOf(clue)))
        for (const draft of already) draft.alerts = [...draft.alerts, ...asked]
        const sceneId = sure[0] ?? tied[0] ?? setups[0]?.id
        if ((!clue.important && !tied.length) || !sceneId || already.length) continue
        const drafts = clueDraft({ reading, book, names, sceneId }, { is: null, name: clue.code ?? clue.title, important: clue.important, truth: clue.truth, reveals: [], ways: [] })
        lost.push(...written(drafts).map((draft) => ({ ...draft, alerts: [...draft.alerts, ...asked] })))
    }
    found.push(...joinClues(lost))
    const drafts = [...(await routeClues(job, desk, setups, outline, found)), ...more]

    /* começo e fim */
    await progress(job, "frame", 0, 2)
    const start = await recap(job)
    await progress(job, "frame", 1, 2)
    const rest = await frame(job, desk, setups, drafts)
    if (config.freedom === "faithful") await progress(job, "check", 1, 1)
    return { scenes: scenes.map(({ id, title, summary, involved, kept }) => ({ id, title, summary, involved, kept })), drafts: [...start, ...rest, ...drafts], gaps, counts: { facts: reading.facts.length, scenes: scenes.length, blocks: start.length + rest.length + drafts.length } }
}

/* ------------------------------------------------------------------ só um trecho */

const shapeOf = (content: PrepContent): RewriteShape => (content.kind === "npc" || content.kind === "clue" || content.kind === "encounter" || content.kind === "reward" ? content.kind : "text")

/** Refaz uma cena ou um bloco com a orientação do mestre; o resto do roteiro não muda. */
export async function rewrite(job: PrepJob, input: RewriteInput): Promise<Rewritten> {
    const { campaignId, _id: sessionId, config } = job.doc
    const { mode, target, guidance } = input
    const setups = job.doc.context!.scenes.map((scene): SceneSetup => ({ ...scene, pace: scene.pace ?? { type: "exploration", required: true, minutes: null }, cites: [] }))
    const blocks = await loadPrepBlocks(campaignId, sessionId, setups.map((scene) => scene.id))
    const alive = blocks.filter((block) => !block.removed)
    const block = target.type === "block" ? alive.find((row) => row.id === target.id) : undefined
    const scene = setups.find((row) => row.id === (target.type === "scene" ? target.id : block?.sceneId))
    if (target.type === "scene" ? !scene : !block) throw new StageError("empty", true)

    if (block?.content.kind === "recap") {
        await progress(job, "frame", 0, 1)
        const drafts = await recap(job, { current: text(block.content.text), guidance })
        if (!drafts.length) throw new StageError("empty", true)
        return { type: "block", id: block.id, drafts: settle(block, drafts, mode), mode }
    }

    const stage = target.type === "scene" || block!.sceneId ? "scene" : "frame"
    const desk = await settleDesk(job, stage)
    const { context, reading } = desk
    // De onde o texto atual saiu vai inteiro ao pedido, mesmo que o fato não diga o nome da cena ou do trecho.
    const origins = (rows: readonly PrepBlock[]) => behind(reading.facts)(rows.flatMap((row) => row.trace.flatMap((segment) => segment.sources)))
    if (target.type === "scene") {
        await progress(job, "scene", 0, 1)
        const clues = alive.flatMap(({ content }) => (content.kind === "clue" && content.ways.some((way) => way.sceneId === scene!.id) ? [`- ${content.title}${content.important ? " (importante)" : ""}: ${text(content.truth)}`] : [])).join("\n")
        const outline = await outlineFor(job, desk, "scene", outlineOf(setups))
        const answer = await askScene(job, desk, setups, outline, { ...scene!, cites: origins(alive.filter((row) => row.sceneId === scene!.id)) }, await outlineFor(job, desk, "scene", clues), guidance, true)
        const drafts = joinClues(sceneDrafts(reading, await loadNames(job.doc.campaignId, context, reading, namesIn(answer.output)), answer))
        return { type: "scene", id: scene!.id, drafts: await routeClues(job, desk, setups, outline, drafts) }
    }

    const { content, sceneId } = block!
    await progress(job, stage, 0, 1)
    const book = refBook([...recordTargets(context), ...sceneTargets(setups)])
    const shape = shapeOf(content)
    const instructions = rewriteInstructions(job.settings.structurer.instructions, config.freedom, shape, mode, ALOUD_BLOCKS.has(content.kind))
    const outline = await outlineFor(job, desk, stage, outlineText(setups, alive))
    const current = text(blockLine(block!))
    const wanted = { kind: content.kind, title: content.title, current, outline, list: desk.names(book, outline, current, guidance), guidance }
    const about = { codes: factCodes(origins([block!])), names: [content.title, scene?.title ?? context.session.title].filter(Boolean), also: () => true }
    const facts = await factsFor(reading, instructions, (facts) => placed(job, rewritePrompt(context, facts, wanted)), (room) => gather(reading, condenser(asks(job), stage), about, room), reading.budget.share)
    const request = { instructions, prompt: placed(job, rewritePrompt(context, facts, wanted)) }
    const run = asks(job)
    const at = async (names: readonly string[]): Promise<Place> => ({ reading, book, names: await loadNames(job.doc.campaignId, context, reading, names), sceneId })
    const drafts = await (async (): Promise<BlockDraft[]> => {
        if (shape === "npc") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.npc, request)
            return npcDraft(await at([row.name]), row)
        }
        if (shape === "clue") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.clue, request)
            // Refazer não escolhe a cena pelo mestre: o aviso continua, e os caminhos ficam sem cena.
            const unsure = block!.alerts.includes("scene")
            const drafts = clueDraft({ ...(await at([])), sceneId: unsure ? null : sceneId }, row)
            return routeClues(job, desk, setups, outline, unsure ? drafts.map((draft) => ({ ...draft, alerts: [...draft.alerts, "scene"] })) : drafts)
        }
        if (shape === "encounter") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.encounter, request)
            return encounterDraft(await at(namesIn({ encounters: [row] })), row)
        }
        if (shape === "reward") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.reward, request)
            return rewardDraft(await at(namesIn({ rewards: [row] })), row)
        }
        const row = await writeStage(run, reading, book, stage, rewriteOutput.text, request)
        if (content.kind !== "pace") return proseDraft(reading, book, content.kind as Exclude<TextBlockKind, "pace">, sceneId, row)
        const out = blockWriter(reading, book)
        return out.done({ ...content, text: out.text(row.text) }, sceneId)
    })()
    if (!drafts[0] || isBlank(drafts[0].content)) throw new StageError("invalid")
    return { type: "block", id: block!.id, drafts: settle(block!, drafts, mode), mode }
}

/** De quem o bloco fala não muda ao reescrever; uma alternativa pode trazer outra ideia. */
function settle(block: PrepBlock, [draft, ...rest]: readonly BlockDraft[], mode: RewriteInput["mode"]): BlockDraft[] {
    if (!draft) return []
    if (mode === "alternative") return [draft, ...rest]
    const before = block.content
    const next = sameSubject(before, draft.content)
    const first = ((): BlockDraft[] => {
        if (mode === "redo" || !isTextBlock(before.kind)) return [{ ...draft, content: next }]
        const joined = deepened(before, next, L.text)
        if (joined) return [{ ...draft, trace: [...block.trace, ...draft.trace], content: joined }]
        // O que já estava escrito fica onde está, e o acréscimo segue nos próximos trechos.
        const kind = before.kind === "pace" ? "notes" : before.kind
        return [{ ...draft, trace: block.trace, content: before }, { ...draft, content: { ...emptyBlock(kind), text: "text" in next ? next.text : "" } as PrepContent }]
    })()
    return [...first, ...rest].map((row, i) => (i ? { ...row, content: { ...row.content, title: continued(next.title, L.title, i) } } : row))
}
const sameSubject = (before: PrepContent, after: PrepContent): PrepContent => ({ ...after, title: before.title || after.title, ...("ref" in before && "ref" in after ? { ref: before.ref ?? after.ref } : {}) }) as PrepContent

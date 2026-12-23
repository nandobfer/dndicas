import { randomUUID } from "node:crypto"
import { CHAPTER_PACE_LABELS } from "../../chapters/constants"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import type { PrepContext, SessionPrepDoc } from "../../models/session-prep"
import { PLAN_LIMITS } from "../../plan/constants"
import { ALOUD_BLOCKS, PREP_BLOCK_LABELS, PREP_LIMITS as L, SCENE_TYPE_LABELS, isTextBlock, type TextBlockKind } from "../../session-prep/constants"
import { deepened } from "../../session-prep/merge"
import { clueWaysOutput, frameOutput, recapOutput, rewriteOutput, sceneOutlineOutput, sceneOutput, type AiProse, type ClueOutline, type PrepContent, type RewriteInput, type SceneOutput } from "../../session-prep/schema"
import { settleScenes, type ProposedScene } from "../../session-prep/scenes"
import { timeText } from "../../session-prep/timing"
import { independentRoutes, isBlank, type BlockDraft, type PrepBlock } from "../../session-prep/types"
import { STRUCTURE_LIMITS } from "../../structure/constants"
import { plainRefs, refBook, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import type { AiSegment } from "../../structure/schema"
import { cut } from "../chapters/context"
import { readScope } from "../chapters/scope"
import { fitSegments } from "../chapters/stages"
import { withoutJournalLinks } from "../journal/markdown"
import { StageError } from "../structure/job"
import { lanes, plain, share, writer, writeStage, type Fact, type Reading } from "../structure/reading"
import { loadPrepBlocks } from "./blocks"
import { blockLine } from "./context"
import { aloudBook, blockWriter, clueDraft, codeIn, encounterDraft, joinClues, loadNames, namesIn, npcDraft, rewardDraft, wayOf, type Names, type Place } from "./drafts"
import { asks, progress, type PrepJob } from "./job"
import { clueWaysInstructions, clueWaysPrompt, frameInstructions, framePrompt, outlineInstructions, outlinePrompt, recapInstructions, recapPrompt, rewriteInstructions, rewritePrompt, sceneInstructions, scenePrompt, type RewriteShape } from "./prompts"

/** Etapas da preparação de uma sessão (DND-130): do trecho das fontes às cenas escritas. Nada é gravado aqui. */

export interface Generated {
    scenes: ProposedScene[]
    drafts: BlockDraft[]
    gaps: SessionPrepDoc["gaps"]
    trimmed: number
}
export type Rewritten = { type: "scene"; id: string; drafts: BlockDraft[] } | { type: "block"; id: string; draft: BlockDraft; mode: RewriteInput["mode"] }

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
        run: asks(job),
        progress: (done, total) => progress(job, "scope", done, total),
    })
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
const sceneRow = (scene: SceneSetup, code: string) => `${code} | ${scene.title} | ${SCENE_TYPE_LABELS[scene.pace.type]} | ${scene.pace.required ? "obrigatória" : "opcional"}${scene.pace.minutes ? ` | ${scene.pace.minutes} min` : ""} | ${cut(scene.summary, 700)}`
const outlineOf = (scenes: readonly SceneSetup[]) => scenes.map((scene, i) => sceneRow(scene, `S${i + 1}`)).join("\n")
const sceneTargets = (scenes: readonly SceneSetup[]) => scenes.map((scene) => place(scene.id, "scene", scene.title))

async function askScene(job: PrepJob, reading: Reading, scenes: readonly SceneSetup[], scene: SceneSetup, clues: string, guidance: string): Promise<{ scene: SceneSetup; book: RefBook; output: SceneOutput }> {
    const context = job.doc.context!
    const own = context.blocks.filter((block) => block.sceneId === scene.id)
    const updatable = own.filter((block) => !block.out && !isTextBlock(block.kind) && block.title)
    const book = refBook([...recordTargets(context), ...sceneTargets(scenes), ...updatable.map((block) => place(block.id, "block", block.title))])
    const names = [scene.title, ...book.rows.filter(({ target }) => target.href && nameKey(scene.summary).includes(nameKey(target.title))).map(({ target }) => target.title)]
    const { freedom } = job.doc.config
    const output = await writeStage(asks(job), reading, book, "scene", sceneOutput, {
        instructions: sceneInstructions(job.settings.structurer.instructions, freedom),
        prompt: scenePrompt(context, share(reading, factCodes(scene.cites), names), {
            book,
            roles: rolesOf(context),
            outline: outlineOf(scenes),
            scene: sceneRow(scene, book.codeOf(scene.id)!),
            clues,
            existing: updatable.map((block) => `${book.codeOf(block.id)} | ${PREP_BLOCK_LABELS[block.kind]} | ${block.title}`).join("\n"),
            out: own.filter((block) => block.out && block.title).map((block) => `${PREP_BLOCK_LABELS[block.kind]} — ${block.title}`),
            guidance,
        }),
    })
    return { scene, book, output }
}

const proseDraft = (reading: Reading, book: RefBook, kind: Exclude<TextBlockKind, "pace">, sceneId: string | null, { title, text: rows }: AiProse): BlockDraft => {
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
        proseDraft(reading, book, "aloud", scene.id, untitled(output.aloud)),
        proseDraft(reading, book, "development", scene.id, untitled(output.development)),
        ...output.npcs.map((row) => npcDraft(at, row)),
        ...output.clues.map((row) => clueDraft(at, row)),
        ...output.encounters.map((row) => encounterDraft(at, row)),
        ...output.rewards.map((row) => rewardDraft(at, row)),
        pace.done({ kind: "pace", title: "", text: pace.text(output.pace), ...scene.pace }, scene.id),
        ...output.alternatives.map((row) => proseDraft(reading, book, "alternative", scene.id, row)),
        proseDraft(reading, book, "notes", scene.id, untitled(output.notes)),
    ])
}

/* ------------------------------------------------------------------ pistas */

const clueIn = (draft: BlockDraft) => (draft.content.kind === "clue" ? draft.content : null)

/** Uma pista importante com um só caminho pede outros; se nem assim houver, o mestre é avisado. */
async function routeClues(job: PrepJob, reading: Reading, scenes: readonly SceneSetup[], drafts: BlockDraft[]): Promise<BlockDraft[]> {
    const context = job.doc.context!
    const alone = (draft: BlockDraft) => Boolean(clueIn(draft)?.important) && independentRoutes(clueIn(draft)!.ways) < L.routes
    const wanted = drafts.filter(alone)
    if (wanted.length) {
        const ids = new Map(wanted.map((draft) => [randomUUID() as string, draft]))
        const book = refBook([...recordTargets(context), ...sceneTargets(scenes), ...[...ids].map(([id, draft]) => place(id, "block", draft.content.title))])
        const rowOf = ([id, draft]: [string, BlockDraft]) => {
            const { title, truth, reveals, ways } = clueIn(draft)!
            return `${book.codeOf(id)} | ${title} | ${text(truth || reveals)} | já existe: ${ways.map((way) => text(way.text)).join(" / ") || "nada"}`
        }
        const { clues } = await writeStage(asks(job), reading, book, "scene", clueWaysOutput, {
            instructions: clueWaysInstructions(job.settings.structurer.instructions, job.doc.config.freedom),
            prompt: clueWaysPrompt(context, share(reading, new Set(), wanted.map((draft) => draft.content.title)), { book, roles: rolesOf(context), outline: outlineOf(scenes), wanted: [...ids].map(rowOf) }),
        })
        for (const row of clues) {
            const draft = ids.get(book.get(codeIn(row.code))?.id ?? "")
            const clue = draft && clueIn(draft)
            if (!draft || !clue) continue
            const out = blockWriter(reading, book)
            const sceneOf = (code: string | null) => {
                const target = code ? book.get(codeIn(code)) : undefined
                return target?.kind === "scene" ? target.id : draft.sceneId
            }
            clue.ways = [...clue.ways, ...row.ways.flatMap((way) => wayOf(out, book, way, sceneOf(way.scene)))].slice(0, L.ways)
            const { trace, alerts } = out.done(clue, draft.sceneId)
            draft.trace.push(...trace)
            draft.alerts = [...new Set([...draft.alerts, ...alerts])]
        }
    }
    for (const draft of drafts) if (alone(draft)) draft.alerts = [...draft.alerts, "single"]
    return drafts
}

/* ------------------------------------------------------------------ começo e fim */

/** A recapitulação só conhece o que foi publicado para o grupo todo: nem os registros nem o resto do contexto chegam a este pedido. */
async function recap(job: PrepJob, now?: { current: string; guidance: string }): Promise<BlockDraft | null> {
    const { told, party } = job.doc.context!
    const facts = told.split("\n").filter((row) => row.trim()).map((row, i): Fact => ({ code: `D${i + 1}`, kind: "event", name: "", text: row, label: "diário", key: nameKey(row), evidence: row, origin: "master", sources: [] }))
    if (!facts.length) return null
    const { freedom } = job.doc.config
    const reading: Reading = { facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), supported: new Set(), context: { freedom, facts, decisions: [] } }
    const book = refBook([])
    const output = await writeStage(asks(job), reading, book, "frame", recapOutput, { instructions: recapInstructions(job.settings.structurer.instructions, freedom), prompt: recapPrompt(reading.context, party, now) })
    // O que não aponta para um acontecimento publicado não é recapitulação.
    const draft = proseDraft(reading, book, "recap", null, untitled(output.recap.filter((row) => !row.invented && row.cites.some((code) => reading.byCode.has(code.trim().toUpperCase())))))
    return isBlank(draft.content) ? null : draft
}

const outlineText = (scenes: readonly SceneSetup[], drafts: readonly Pick<PrepBlock, "content" | "sceneId">[]) =>
    cut(scenes.map((scene, i) => [sceneRow(scene, `S${i + 1}`), ...drafts.filter((draft) => draft.sceneId === scene.id && draft.content.kind !== "aloud").map((draft) => `- ${blockLine(draft, 350)}`)].join("\n")).join("\n"), 24_000)

async function frame(job: PrepJob, reading: Reading, scenes: readonly SceneSetup[], drafts: readonly BlockDraft[]): Promise<BlockDraft[]> {
    const context = job.doc.context!
    const characters = context.characters.map((row) => place(row.id, "character", row.name))
    const book = refBook([...characters, ...recordTargets(context).filter((target) => target.kind !== "character"), ...sceneTargets(scenes)])
    const rows = context.characters.map((row) => `${book.codeOf(row.id)} | ${row.name}${row.low ? " | pouco presente" : ""}${row.text ? `\n${row.text}` : ""}`)
    const output = await writeStage(asks(job), reading, book, "frame", frameOutput, {
        instructions: frameInstructions(job.settings.structurer.instructions, job.doc.config.freedom),
        prompt: framePrompt(context, share(reading, new Set(), [context.session.title, ...context.characters.map((row) => row.name)]), {
            book,
            roles: rolesOf(context),
            outline: outlineText(scenes, drafts),
            characters: rows.join("\n"),
            out: context.blocks.filter((block) => !block.sceneId && block.out && block.title).map((block) => `${PREP_BLOCK_LABELS[block.kind]} — ${block.title}`),
            guidance: job.doc.config.guidance,
        }),
    })
    const session = (kind: Parameters<typeof proseDraft>[2], row: AiProse, sceneId: string | null = null) => proseDraft(reading, book, kind, sceneId, row)
    const spotlights = output.spotlights.flatMap((row) => {
        const who = book.get(codeIn(row.character))
        if (who?.kind !== "character") return []
        const scene = row.scene ? book.get(codeIn(row.scene)) : undefined
        return [session("spotlight", { title: who.title, text: row.text }, scene?.kind === "scene" ? scene.id : null)]
    })
    return written([session("resume", untitled(output.resume)), session("opening", untitled(output.opening)), session("notes", untitled(output.notes)), ...spotlights, ...output.endings.map((row) => session("ending", row)), ...output.hooks.map((row) => session("hook", row))])
}

/* ------------------------------------------------------------------ a sessão inteira */

const timeOf = ({ minutes, pace }: SessionPrepDoc["config"]) => `${minutes ? timeText(minutes) : "duração não informada; pense em uma noite comum de 3 a 4 h"}, ritmo ${CHAPTER_PACE_LABELS[pace].toLowerCase()}.`

export async function prepare(job: PrepJob): Promise<Generated> {
    const { doc, settings } = job
    const { config } = doc
    const context = doc.context!
    const { reading, gaps, trimmed } = await read(job)

    /* cenas e pistas */
    await progress(job, "outline", 0, 1)
    const book = refBook([...recordTargets(context), ...context.covers.map((row) => place(row.id, "situation", row.title)), ...context.scenes.map((scene) => place(scene.id, "scene", scene.title))])
    const present = new Set(context.scenes.map((scene) => scene.id))
    const told = await writeStage(asks(job), reading, book, "outline", sceneOutlineOutput, {
        instructions: outlineInstructions(settings.structurer.instructions, config.freedom),
        prompt: outlinePrompt(context, reading.context, {
            book,
            roles: rolesOf(context),
            planned: context.covers.map((row) => `${book.codeOf(row.id)} | ${row.label} | ${row.title} | ${row.text}`).join("\n"),
            existing: context.scenes.map((scene) => `${book.codeOf(scene.id)} | ${scene.title}${scene.mine ? " | do mestre" : ""}${scene.summary ? ` | ${cut(scene.summary, 400)}` : ""}`).join("\n"),
            // A cena que a IA escreveu e não está mais na sessão foi tirada pelo mestre.
            out: doc.wrote.filter((row) => !present.has(row.id)).map((row) => row.title),
            time: timeOf(config),
            guidance: config.guidance,
        }),
    })
    const settled = settleScenes(context.scenes, told.scenes.map((row) => {
        const target = row.is ? book.get(codeIn(row.is)) : undefined
        return { ...row, title: plainRefs(row.title, book).slice(0, PLAN_LIMITS.title), claimed: target?.kind === "scene" ? target.id : null }
    }), randomUUID)
    const known = new Map(context.scenes.map((scene) => [scene.id, scene]))
    const scenes = settled.map(({ id, row }): ProposedScene & SceneSetup => {
        const before = known.get(id)
        const pace = { type: "exploration" as const, required: true, minutes: null }
        if (!row) return { id, title: before!.title, summary: before!.summary, involved: [], kept: true, pace: before!.pace ?? pace, cites: [] }
        const write = writer(reading, book)
        return {
            id,
            title: row.title,
            summary: fitSegments(write.segments(row.summary), PLAN_LIMITS.text).map((segment) => segment.text).join("\n\n"),
            involved: write.refs(row.involved, ENTITIES, STRUCTURE_LIMITS.involved).filter((entry) => /^[a-f0-9]{24}$/.test(entry)),
            kept: false,
            pace: { type: row.type, required: row.required, minutes: row.minutes },
            cites: row.summary.flatMap((segment) => segment.cites),
        }
    })
    // Nos pedidos seguintes os códigos são outros: o resumo vai sem links.
    const setups: SceneSetup[] = scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: text(scene.summary), pace: scene.pace, cites: scene.cites }))
    const byTitle = new Map(setups.map((scene) => [nameKey(scene.title), scene.id]))
    const scenesFor = (clue: ClueOutline) => clue.scenes.flatMap((name) => {
        const target = book.get(codeIn(name))
        return (target?.kind === "scene" ? target.id : byTitle.get(nameKey(plainRefs(name, book)))) ?? []
    })
    const truthOf = (clue: ClueOutline) => plain(reading, book, [clue.truth])
    const titleOf = (clue: ClueOutline) => plainRefs(clue.title, book).slice(0, L.title)
    const cluesIn = (sceneId: string) => told.clues.filter((clue) => scenesFor(clue).includes(sceneId)).map((clue) => `- ${titleOf(clue)}${clue.important ? " (importante)" : ""}: ${truthOf(clue)}`).join("\n")

    /* cada cena */
    let done = 0
    await progress(job, "scene", 0, setups.length)
    const answers = await lanes(setups, settings.concurrency, async (scene) => {
        const answer = await askScene(job, reading, setups, scene, cluesIn(scene.id), config.guidance)
        await progress(job, "scene", ++done, setups.length)
        return answer
    })
    const names = await loadNames(job.doc.campaignId, context, reading, answers.flatMap(({ output }) => namesIn(output)))
    const drafts = joinClues(answers.flatMap((answer) => sceneDrafts(reading, names, answer)))
    const important = new Set(told.clues.filter((clue) => clue.important).map((clue) => nameKey(titleOf(clue))))
    for (const draft of drafts) if (draft.content.kind === "clue" && important.has(nameKey(draft.content.title))) draft.content.important = true
    // Uma pista importante que nenhuma cena escreveu não some: fica com a verdade e sem caminho.
    for (const clue of told.clues) {
        const sceneId = scenesFor(clue)[0] ?? setups[0]?.id
        if (!clue.important || !sceneId || drafts.some((draft) => draft.content.kind === "clue" && nameKey(draft.content.title) === nameKey(titleOf(clue)))) continue
        const draft = clueDraft({ reading, book, names, sceneId }, { is: null, name: clue.code ?? clue.title, important: true, truth: clue.truth, reveals: null, ways: [] })
        if (!isBlank(draft.content)) drafts.push(draft)
    }
    await routeClues(job, reading, setups, drafts)

    /* começo e fim */
    await progress(job, "frame", 0, 2)
    const start = await recap(job)
    await progress(job, "frame", 1, 2)
    const rest = await frame(job, reading, setups, drafts)
    if (config.freedom === "faithful") await progress(job, "check", 1, 1)
    return { scenes: scenes.map(({ id, title, summary, involved, kept }) => ({ id, title, summary, involved, kept })), drafts: [...(start ? [start] : []), ...rest, ...drafts], gaps, trimmed }
}

/* ------------------------------------------------------------------ só um trecho */

const shapeOf = (content: PrepContent): RewriteShape => (content.kind === "npc" || content.kind === "clue" || content.kind === "encounter" || content.kind === "reward" ? content.kind : "text")

/** Refaz uma cena ou um bloco com a orientação do mestre; o resto do roteiro não muda. */
export async function rewrite(job: PrepJob, input: RewriteInput): Promise<Rewritten> {
    const { campaignId, _id: sessionId, config } = job.doc
    const context = job.doc.context!
    const { mode, target, guidance } = input
    const setups = context.scenes.map((scene): SceneSetup => ({ ...scene, pace: scene.pace ?? { type: "exploration", required: true, minutes: null }, cites: [] }))
    const blocks = await loadPrepBlocks(campaignId, sessionId, setups.map((scene) => scene.id))
    const alive = blocks.filter((block) => !block.removed)
    const block = target.type === "block" ? alive.find((row) => row.id === target.id) : undefined
    const scene = setups.find((row) => row.id === (target.type === "scene" ? target.id : block?.sceneId))
    if (target.type === "scene" ? !scene : !block) throw new StageError("empty", true)

    if (block?.content.kind === "recap") {
        await progress(job, "frame", 0, 1)
        const draft = await recap(job, { current: text(block.content.text), guidance })
        if (!draft) throw new StageError("empty", true)
        return { type: "block", id: block.id, draft: settle(block, draft, mode), mode }
    }

    const { reading } = await read(job)
    if (target.type === "scene") {
        await progress(job, "scene", 0, 1)
        const clues = alive.flatMap(({ content }) => (content.kind === "clue" && content.ways.some((way) => way.sceneId === scene!.id) ? [`- ${content.title}${content.important ? " (importante)" : ""}: ${text(content.truth)}`] : [])).join("\n")
        const answer = await askScene(job, reading, setups, scene!, clues, guidance)
        const drafts = joinClues(sceneDrafts(reading, await loadNames(job.doc.campaignId, context, reading, namesIn(answer.output)), answer))
        return { type: "scene", id: scene!.id, drafts: await routeClues(job, reading, setups, drafts) }
    }

    const { content, sceneId } = block!
    await progress(job, sceneId ? "scene" : "frame", 0, 1)
    const book = refBook([...recordTargets(context), ...sceneTargets(setups)])
    const shape = shapeOf(content)
    const request = {
        instructions: rewriteInstructions(job.settings.structurer.instructions, config.freedom, shape, mode, ALOUD_BLOCKS.has(content.kind)),
        prompt: rewritePrompt(context, share(reading, new Set(), [content.title, scene?.title ?? context.session.title].filter(Boolean)), { kind: content.kind, title: content.title, current: text(blockLine(block!, L.text)), outline: outlineText(setups, alive), book, roles: rolesOf(context), guidance }),
    }
    const stage = sceneId ? "scene" : "frame"
    const run = asks(job)
    const at = async (names: readonly string[]): Promise<Place> => ({ reading, book, names: await loadNames(job.doc.campaignId, context, reading, names), sceneId })
    const draft = await (async (): Promise<BlockDraft> => {
        if (shape === "npc") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.npc, request)
            return npcDraft(await at([row.name]), row)
        }
        if (shape === "clue") {
            const row = await writeStage(run, reading, book, stage, rewriteOutput.clue, request)
            return (await routeClues(job, reading, setups, [clueDraft(await at([]), row)]))[0]!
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
    if (isBlank(draft.content)) throw new StageError("invalid")
    return { type: "block", id: block!.id, draft: settle(block!, draft, mode), mode }
}

/** De quem o bloco fala não muda ao reescrever; uma alternativa pode trazer outra ideia. */
function settle(block: PrepBlock, draft: BlockDraft, mode: RewriteInput["mode"]): BlockDraft {
    const before = block.content
    if (mode === "deepen") return { ...draft, trace: isTextBlock(before.kind) ? [...block.trace, ...draft.trace] : draft.trace, content: deepened(before, sameSubject(before, draft.content), L.text) }
    return mode === "redo" ? { ...draft, content: sameSubject(before, draft.content) } : draft
}
const sameSubject = (before: PrepContent, after: PrepContent): PrepContent => ({ ...after, title: before.title || after.title, ...("ref" in before && "ref" in after ? { ref: before.ref ?? after.ref } : {}) }) as PrepContent

import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { CHAPTER_FAILURES, CHAPTER_LIMITS as L, isCast } from "../../chapters/constants"
import { neededChapters } from "../../chapters/impacts"
import { suggestOptions, withSuggestions } from "../../chapters/options"
import type { ChapterCommand, ChapterStartInput, PartEdit } from "../../chapters/schema"
import { mergeSessions, moveSession, splitSession } from "../../chapters/sessions"
import { isEssentialPart, partNeeding, raisedParts, shotOf, timedIn } from "../../chapters/timing"
import { effectivePart, independentWays, type ChapterPacing, type PartContent, type PlanPacing, type SessionDraft, type SessionOption } from "../../chapters/types"
import type { PlayTime } from "../../format/budget"
import { effectivePacing } from "../../format/view"
import { chapterPreps, type ChapterPrepDoc } from "../../models/chapters"
import { JournalEntries } from "../../models/journal"
import { CampaignPlans } from "../../models/plan"
import { PlanError } from "../../plan/commands"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent } from "../../plan/types"
import { editedSegment } from "../../structure/provenance"
import { recordOf } from "../analysis/records"
import { requireWritable, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { contentOf } from "../plan/plan"
import { countRequest, countResume, countSuggestions, runsCancelled } from "../preparation-telemetry"
import { MILESTONE_BEAT_LABELS } from "../../structure/constants"
import { loadPlanning, savePlayTime } from "../defaults"
import { announceTime, changesOf } from "../structure/commands"
import { settleItem } from "../structure/items"
import { longText, plain, textOf } from "../structure/sheets"
import { chapterConflict, chapterMissing, chapterRunning, partMissing } from "./access"
import { operationOf } from "./job"
import { loadParts, storeParts, type StoredPart } from "./parts"
import { requireChapter, scopesOf } from "./queries"
import { auditChapter, notifyChapters } from "./realtime"
import { planDocOf, sessionsIn } from "./round"
import { chapterState, partsNow, type ChapterState } from "./state"
import { wakeChapters } from "./wake"
import { hasHappened } from "../../plan/view"
import { livedEntries } from "../plan/facts"

/** Decisões do mestre sobre a preparação de capítulos (DND-129). Toda gravação confere a revisão que ele viu. */

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, CHAPTER_FAILURES.unavailable, "AI_UNAVAILABLE")
}
/** Todo início diz quem o pediu: o de agora apaga o de antes. */
const begin = (by: string | null = null) => ({ state: "running" as const, by, attempts: 0, next: Date.now(), startedAt: Date.now(), updatedAt: Date.now(), progress: { stage: "scope" as const, done: 0, total: 1 } })
const RELEASE = { failure: 1, claim: 1, until: 1 } as const

async function announce(master: Master, chapterId: string, action: string, details: Record<string, unknown> = {}) {
    await auditChapter(master.userId, chapterId, { action, ...details })
    await notifyChapters(master.campaignId, master.userId)
}
const livedChapter = () => new DomainError(409, "Este capítulo já aconteceu e não pode ser preparado.", "PLAN_LIVED")
/** Capítulo do plano que ainda não aconteceu. */
async function requireOpenChapters(campaignId: string, content: PlanContent, ids: readonly string[], session?: ClientSession) {
    const chapters = ids.map((id) => requireChapter(content, id))
    const lived = await livedEntries(campaignId, content, session)
    if (chapters.some((chapter) => hasHappened(chapter, lived))) throw livedChapter()
    return lived
}
const planNow = async (campaignId: string, session?: ClientSession) => contentOf(await planDocOf(campaignId, session))
const preferred = (campaignId: string, { minutes, pace }: PlanPacing, session: ClientSession) => CampaignPlans.updateOne({ campaignId }, { $set: { pacing: { minutes, pace } } }, { session })

/** Um capítulo ou um lote: cada um com a sua preparação, e todos começam ou nenhum começa. */
export async function startChapters(master: Master, input: ChapterStartInput, by?: string) {
    await requireAgent()
    const { campaignId, userId } = master
    const content = await planNow(campaignId)
    await requireOpenChapters(campaignId, content, input.chapters.map((chapter) => chapter.id))
    const scopes = new Map(await Promise.all(input.chapters.map(async (chapter) => [chapter.id, await scopesOf(campaignId, content, chapter)] as const)))
    const { format, defaults } = await loadPlanning(campaignId)
    const shots = format === "one_shot"
    if (input.sessions !== undefined && !shots) throw state("Esta campanha não é mais uma one-shot. Confira o formato e tente de novo.")
    const time: PlayTime = { sessions: input.sessions === undefined ? defaults.sessions : input.sessions, minutes: input.minutes }
    const batch = randomUUID()
    const ids = new Set(input.chapters.map((chapter) => chapter.id))
    const starting = mongoose.connection.transaction(async (session) => {
        for (const { id, revision } of input.chapters) {
            const fresh = {
                ...begin(by),
                instance: instance(),
                ownerId: userId,
                config: { minutes: input.minutes, pace: input.pace, freedom: input.freedom, guidance: input.guidance, scopes: scopes.get(id)!, ...(shots ? { oneShot: shotOf(content, id, { ...defaults, ...time }) } : {}) },
                batch,
                waits: neededChapters(content, id, ids),
                alone: [],
                context: null,
                known: [],
            }
            if (revision === 0) {
                await chapterPreps().insertOne({ _id: id, campaignId, ...fresh, revision: 1, generation: 1, round: 1, gaps: [], trimmed: 0, options: [], chosen: null, told: [] }, { session })
                continue
            }
            const saved = await chapterPreps().updateOne({ _id: id, campaignId, revision, state: { $ne: "running" } }, { $set: fresh, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { ...RELEASE, redo: 1 } }, { session })
            if (!saved.matchedCount) throw chapterConflict()
        }
        await preferred(campaignId, input, session)
    })
    // Duas janelas começando ao mesmo tempo: só a primeira vale.
    await starting.catch((error: { code?: number }) => {
        throw error.code === 11000 ? chapterConflict() : error
    })
    countRequest("chapter.run", input.chapters.length)
    if (shots && (await savePlayTime(campaignId, time))) await announceTime(master, time)
    wakeChapters()
    for (const { id } of input.chapters) await auditChapter(userId, id, { action: "iniciar", batch: input.chapters.length, scopes: scopes.get(id)!.length, freedom: input.freedom })
    await notifyChapters(campaignId, userId)
}

/** Continua de onde parou: o contexto é o mesmo, então o que já foi respondido não é pedido de novo. */
export async function retryChapter(master: Master, chapterId: string, revision: number, by?: string) {
    await requireAgent()
    await requireOpenChapters(master.campaignId, await planNow(master.campaignId), [chapterId])
    const saved = await chapterPreps().findOneAndUpdate({ _id: chapterId, campaignId: master.campaignId, revision, state: { $in: ["failed", "canceled"] } }, { $set: { ...begin(by), instance: instance(), ownerId: master.userId }, $inc: { revision: 1, generation: 1 }, $unset: RELEASE }, { projection: { redo: 1 } })
    if (!saved) throw chapterConflict()
    countResume(operationOf(saved), "master")
    wakeChapters()
    await announce(master, chapterId, "continuar")
}

/** `by`: só a execução que esta rodada da one-shot pediu. */
export async function cancelChapter(master: Master, chapterId: string, by?: string) {
    const { campaignId } = master
    const saved = await chapterPreps().findOneAndUpdate({ _id: chapterId, campaignId, state: "running", ...(by ? { by } : {}) }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { projection: { redo: 1 } })
    if (!saved) return
    runsCancelled(operationOf(saved))
    // Quem esperava por este segue já, sem ele.
    await chapterPreps().updateMany({ campaignId, waits: chapterId, state: "running", claim: { $exists: false } }, { $set: { next: Date.now() } })
    wakeChapters()
    await announce(master, chapterId, "parar")
}

export async function redoPart(master: Master, chapterId: string, revision: number, id: string, guidance: string) {
    await requireAgent()
    const { campaignId } = master
    const kind = await mongoose.connection.transaction(async (session) => {
        const content = await planNow(campaignId, session)
        const lived = await requireOpenChapters(campaignId, content, [chapterId], session)
        const { parts, places } = partsNow(await loadParts(campaignId, chapterId, session), content, chapterId, lived)
        const part = parts.find((row) => row.id === id)
        if (!part) throw partMissing()
        const place = places.get(id)!
        if (part.locked || part.status === "rejected" || (part.status === "approved" && isCast(part.kind)) || place === "lived" || place === "removed") throw new DomainError(409, "Só dá para refazer algo que está no capítulo, desbloqueado e ainda por acontecer.", "INVALID_STATE")
        const saved = await chapterPreps().updateOne({ _id: chapterId, campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(), instance: instance(), ownerId: master.userId, context: null, known: [], waits: [], alone: [], redo: { part: id, guidance } }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: RELEASE }, { session })
        if (!saved.matchedCount) throw chapterConflict()
        // O que veio do plano passa a ser guardado aqui, para a IA partir do texto de agora.
        await storeParts(campaignId, chapterId, parts, session)
        return part.kind
    })
    countRequest("chapter.redo")
    wakeChapters()
    await announce(master, chapterId, "refazer-parte", { kind })
}

/* ------------------------------------------------------------------ revisão */

const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const state = (message: string) => new DomainError(409, message, "INVALID_STATE")
const pendingOnly = (part: StoredPart) => {
    if (part.status !== "pending") throw state("Isto já foi decidido. O que está no plano se edita no painel do capítulo.")
}

/** O que a edição aponta precisa existir na proposta ou na campanha, e ser do tipo certo. */
async function checkEdit(campaignId: string, part: StoredPart, changes: PartEdit, parts: readonly StoredPart[], content: PlanContent, session: ClientSession) {
    const alive = parts.filter((row) => row.status !== "rejected" && row.id !== part.id)
    const own = (test: (row: StoredPart) => boolean) => new Set(alive.filter(test).map((row) => row.id))
    const nodes = (...kinds: string[]) => new Set(content.nodes.filter((node) => kinds.includes(node.kind) && node.id !== part.id).map((node) => node.id))
    const [situations, milestones] = [own((row) => row.section === "situation"), own((row) => row.kind === "milestone")]
    if (changes.parent && (part.kind !== "milestone" || !situations.has(changes.parent))) throw wrong("Escolha uma situação desta proposta.")
    const steps = part.kind === "milestone" ? [milestones, nodes("milestone")] : [situations]
    if (changes.requires?.some((id) => !steps.some((ids) => ids.has(id)))) throw wrong("Algo de que isto depende não está mais na proposta.")
    const targets = [milestones, nodes("milestone", "chapter")]
    if (changes.choices?.some(({ target }) => target && !targets.some((ids) => ids.has(target)))) throw wrong("O destino de uma escolha não existe mais.")
    const cast = own((row) => isCast(row.kind))
    const cited = [...(changes.involved ?? []), ...(changes.relations ?? []).map((row) => row.id), ...(changes.participants ?? []), ...(changes.ways ?? []).flatMap((way) => way.entry ?? []), ...(changes.location ? [changes.location] : []), ...(changes.entry ? [changes.entry] : [])]
    if (cited.includes(part.id)) throw wrong("Uma ficha não pode citar a si mesma.")
    const outside = [...new Set(cited.filter((id) => !cast.has(id)))]
    if (outside.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, _id: { $in: outside.filter((id) => /^[a-f0-9]{24}$/.test(id)) } }).session(session)) !== outside.length) throw wrong("Um registro escolhido não existe mais.")
}

function editOf(part: StoredPart, { parent, ways, entry, minutes, required, scope, participants, ...changes }: PartEdit): Partial<PartContent> {
    const before = effectivePart(part)
    const edit: Partial<PartContent> = { ...part.edit, ...changesOf(part, changes) }
    if (ways) edit.ways = ways.map((row) => ({ ...editedSegment(before.ways.find((other) => other.id === row.id), row.text), id: row.id, entry: row.entry }))
    for (const [key, value] of Object.entries({ parent, entry, minutes, required, scope, participants })) if (value !== undefined) Object.assign(edit, { [key]: value })
    const next = { ...part.machine, ...edit }
    const max = part.kind === "block" ? PLAN_LIMITS.block : part.kind === "milestone" ? PLAN_LIMITS.text : Infinity
    if (plain(textOf(next.segments)).length > max) throw longText(next.title || "Este trecho", max)
    return edit
}
/** Sem isto a história não chega ao fim: não vai para "se der tempo". */
function requireSpare(part: StoredPart, parts: readonly StoredPart[]) {
    const { title, beat } = effectivePart(part)
    if (isEssentialPart({ beat })) throw state(`“${title}” é o momento “${MILESTONE_BEAT_LABELS[beat!]}” da aventura e precisa ficar.`)
    const by = partNeeding(timedIn(parts), part.id)
    if (by) throw state(`“${by}” depende de “${title}”. Mude a dependência antes.`)
}
/** Numa one-shot, aquilo de que o essencial depende também é essencial. */
function raised(parts: readonly StoredPart[]): StoredPart[] {
    if (!parts.some((part) => part.machine.required !== undefined)) return []
    const ids = new Set(raisedParts(timedIn(parts)))
    return parts.filter((part) => ids.has(part.id)).map((part) => ({ ...part, machine: { ...part.machine, required: true }, edit: part.edit && { ...part.edit, ...(part.edit.required === undefined ? {} : { required: true }) } }))
}
/** O aviso de caminho único acompanha as formas de descobrir que o mestre deixou. */
const alertsOf = (part: StoredPart, content: PartContent) => [...part.alerts.filter((alert) => alert !== "reference" && alert !== "single"), ...(part.section === "revelation" && independentWays(content.ways) < L.routes ? (["single"] as const) : [])]

/** Muda uma parte ou várias; devolve só as que mudaram. */
async function changedParts(master: Master, command: ChapterCommand, { parts, places, records }: ChapterState, content: PlanContent, session: ClientSession): Promise<StoredPart[] | null> {
    const find = (id: string) => {
        const part = parts.find((row) => row.id === id)
        if (!part) throw partMissing()
        return part
    }
    switch (command.type) {
        case "reject":
            return command.ids.map(find).map((part) => {
                pendingOnly(part)
                return { ...part, status: "rejected" }
            })
        case "edit": {
            const part = find(command.id)
            pendingOnly(part)
            await checkEdit(master.campaignId, part, command.changes, parts, content, session)
            // Sem mudanças, a edição só confirma o que está escrito e tira os avisos.
            if (command.changes.required === false) requireSpare(part, parts)
            const edit = editOf(part, command.changes)
            const next = { ...part, edit: Object.keys(edit).length ? edit : null, news: false, alerts: alertsOf(part, { ...part.machine, ...edit }) }
            return [next, ...raised(parts.map((row) => (row === part ? next : row)))]
        }
        case "revert": {
            const part = find(command.id)
            pendingOnly(part)
            return [{ ...part, edit: null, news: false, alerts: alertsOf(part, part.machine) }]
        }
        case "reopen": {
            const part = find(command.id)
            if (part.status === "rejected") return [{ ...part, status: "pending" }]
            if (places.get(part.id) !== "removed") throw state("Isto já está na proposta.")
            return [{ ...part, status: "pending", update: null, machine: { ...part.machine, ...part.update }, last: null }]
        }
        case "lock":
            return [{ ...find(command.id), locked: command.locked }]
        case "take": {
            const part = find(command.id)
            if (!part.update) throw partMissing()
            return [{ ...part, take: command.take }]
        }
        case "target": {
            const part = find(command.id)
            pendingOnly(part)
            if (!isCast(part.kind)) throw partMissing()
            if (command.target === "new") {
                // Os homônimos de agora entram nas opções: escolher “novo” diante deles é uma decisão.
                const seen = settleItem({ ...part, target: "new" }, records, new Set(parts.map((row) => row.id)), isCast)
                return [{ ...part, target: "new", options: seen.options, picked: true }]
            }
            const record = recordOf(records, command.target)
            if (!record || !(record.kind === part.kind || (part.kind === "npc" && record.kind === "character"))) throw wrong("Este registro não existe mais ou é de outro tipo.")
            return [{ ...part, target: record.id, options: [...new Set([record.id, ...part.options])], picked: true }]
        }
        default:
            return null
    }
}

/** Arranjos do mestre guardados para comparar. */
const MINE = 4
/** A divisão escolhida com uma mudança. Uma calculada, ou a do plano, não é alterada: a mudança vira um arranjo do mestre. */
function rearranged({ options, chosen, sessions }: ChapterState, change: (sessions: SessionDraft[]) => SessionDraft[]): Pick<ChapterPrepDoc, "options" | "chosen"> {
    const next = change(sessions)
    if (next.length > L.sessions) throw new DomainError(400, `Um capítulo aceita até ${L.sessions} sessões.`, "CHAPTER_LIMIT")
    const own = options.find((option) => option.id === chosen && option.origin === "mine")
    if (own) return { options: options.map((option) => (option === own ? { ...own, sessions: next } : option)), chosen }
    const mine: SessionOption = { id: randomUUID(), origin: "mine", sessions: next }
    const kept = options.filter((option) => option.origin === "mine").slice(-(MINE - 1))
    return { options: [...options.filter((option) => option.origin !== "mine" || kept.includes(option)), mine], chosen: mine.id }
}

function changedSessions(command: ChapterCommand, now: ChapterState, doc: ChapterPrepDoc, content: PlanContent): Partial<Pick<ChapterPrepDoc, "options" | "chosen" | "config">> {
    const { units, options, chosen } = now
    switch (command.type) {
        case "choose":
            if (!options.some((option) => option.id === command.option)) throw partMissing()
            return { options, chosen: command.option }
        case "pacing": {
            const { oneShot } = doc.config
            const minutes = command.minutes === undefined ? doc.config.minutes : command.minutes
            if (command.sessions !== undefined && !oneShot) throw state("Esta preparação não é de uma one-shot.")
            const pacing: ChapterPacing = { minutes, pace: command.pace, ...(oneShot ? { oneShot: shotOf(content, doc._id, { ...oneShot.defaults, minutes, ...(command.sessions === undefined ? {} : { sessions: command.sessions }) }) } : {}) }
            const suggested = suggestOptions(units, pacing, sessionsIn(content, doc._id, now.lived), options.flatMap((option) => option.sessions), randomUUID)
            return { config: { ...doc.config, ...pacing }, ...withSuggestions(options, chosen, suggested, units, pacing) }
        }
        case "session-merge":
            return rearranged(now, (sessions) => mergeSessions(sessions, command.id))
        case "session-split":
            return rearranged(now, (sessions) => {
                const first = sessions.find((session) => session.id === command.id)?.covers[command.at]
                return splitSession(sessions, command.id, command.at, { id: randomUUID(), title: units.find((unit) => unit.id === first)?.title.slice(0, PLAN_LIMITS.title) || "Nova sessão" })
            })
        case "session-move":
            return rearranged(now, (sessions) => moveSession(sessions, command.id, command.index, units))
        case "session-edit":
            return rearranged(now, (sessions) => {
                if (!sessions.some((session) => session.id === command.id)) throw partMissing()
                return sessions.map((session) => (session.id === command.id ? { ...session, title: command.title, summary: command.summary } : session))
            })
        default:
            throw partMissing()
    }
}

export async function commandChapter(master: Master, chapterId: string, revision: number, command: ChapterCommand) {
    requireWritable(master)
    const { campaignId } = master
    let retimed: PlayTime | null = null
    await mongoose.connection.transaction(async (session) => {
        retimed = null
        const doc = await chapterPreps().findOneAndUpdate({ _id: chapterId, campaignId, revision }, { $inc: { revision: 1 }, $set: { updatedAt: Date.now() } }, { session })
        if (!doc) throw (await chapterPreps().findOne({ _id: chapterId, campaignId }, { session, projection: { _id: 1 } })) ? chapterConflict() : chapterMissing()
        const content = await planNow(campaignId, session)
        requireChapter(content, chapterId)
        const now = await chapterState(doc, content, session)
        const changed = await changedParts(master, command, now, content, session)
        if (changed) {
            const byId = new Map(changed.map((part) => [part.id, part]))
            // As demais voltam como estavam guardadas: o destino calculado agora não é uma decisão do mestre.
            const { parts } = partsNow(await loadParts(campaignId, chapterId, session), content, chapterId, now.lived)
            return storeParts(campaignId, chapterId, parts.map((part) => byId.get(part.id) ?? part), session)
        }
        // A rodada em andamento vai refazer as divisões: mudar agora se perderia.
        if (doc.state === "running") throw chapterRunning()
        try {
            const saved = changedSessions(command, now, doc, content)
            await chapterPreps().updateOne({ _id: chapterId, campaignId }, { $set: saved }, { session })
            if (command.type === "pacing") {
                const { defaults } = await loadPlanning(campaignId, session)
                const { oneShot } = doc.config
                const { sessions, minutes = doc.config.minutes } = command
                // Na one-shot, só o que o mestre mudou vira o previsto: o tempo desta preparação pode ser anterior ao das Configurações.
                const longer = command.minutes !== undefined && (sessions !== undefined || minutes !== doc.config.minutes)
                const kept = !oneShot || longer ? minutes : (effectivePacing((await planDocOf(campaignId, session))?.pacing, defaults.minutes)?.minutes ?? null)
                await preferred(campaignId, { minutes: kept, pace: command.pace }, session)
                const time: PlayTime = { sessions: sessions === undefined ? defaults.sessions : sessions, minutes: longer ? minutes : defaults.minutes }
                if (oneShot && (longer || sessions !== undefined) && (await savePlayTime(campaignId, time, session))) retimed = time
            }
        } catch (error) {
            throw error instanceof PlanError ? new DomainError(400, error.message, error.code) : error
        }
    })
    if (retimed) await announceTime(master, retimed)
    // Só o que estava pendente pode ser recusado.
    if (command.type === "reject") countSuggestions("chapters", "discarded", new Set(command.ids).size)
    await announce(master, chapterId, command.type)
}


import type { ClientSession } from "mongoose"
import { storyDate } from "../../arcs/calendar"
import { decidedEvents } from "../../arcs/clocks"
import type { ProposalDto } from "../../arcs/dto"
import { completionEffects, propose } from "../../arcs/propose"
import type { StoryInput, StoryMove, TimeSpan } from "../../arcs/types"
import { arcReadings, clocks, storyDates, storyMoves, storyTimes, timeSpans, type ArcReadingDoc, type StoryMoveDoc, type StoryTimeDoc } from "../../models/arcs"
import { JournalEntries } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { plays, type PlayDoc } from "../../models/plays"
import type { PlanContent } from "../../plan/types"
import { playOf, type PlayWhen } from "../../play/when"
import { withoutJournalLinks } from "../journal/markdown"
import { sha256 } from "../materials/job"
import { contentOf } from "../plan/plan"
import { spanVersion } from "./calendar"

/** O que as regras de arcos e relógios leem (DND-141). Só lê: as propostas são refeitas a partir daqui, a cada vez. */
export const stampOf = (...parts: unknown[]) => sha256(JSON.stringify(parts)).slice(0, 16)

/** O texto como a IA o lê, e a marca dele: um fato só é lido de novo quando ela muda. */
export const plain = (text: string) => withoutJournalLinks(text).trim()
export const factStamp = (title: string, body: string) => stampOf(title, plain(body))

export interface StoryPlayRow {
    id: string
    title: string
    startedAt: number
    when?: PlayWhen
    closed: boolean
    /** Muda quando o mestre mexe no que contou da partida. */
    stamp: string
}
type TriggerDoc = Extract<ArcReadingDoc, { kind: "trigger" }>
export interface Story extends StoryInput {
    campaignId: string
    plan: { content: PlanContent; revision: number }
    time: Pick<StoryTimeDoc, "calendar" | "revision" | "seq">
    plays: StoryPlayRow[]
    readings: Omit<StoryInput["readings"], "triggers"> & { triggers: TriggerDoc[]; ideas: Extract<ArcReadingDoc, { kind: "ideas" }>[] }
    /** Revisão de cada fato, para saber se há algo que a IA ainda não leu. */
    revisions: string
}

const idOf = <T extends { _id: string; campaignId: string }>({ _id, campaignId: _campaign, ...rest }: T): Omit<T, "_id" | "campaignId"> & { id: string } => ({ id: _id, ...rest })
const dayOf = (at: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(at)
const playRow = (play: Pick<PlayDoc, "_id" | "title" | "startedAt" | "when" | "status" | "revision" | "recordings">): StoryPlayRow => {
    const when = play.recordings.length ? undefined : play.when
    return { id: play._id, title: play.title || playOf("Sessão", play.startedAt, when, dayOf), startedAt: play.startedAt, ...(when ? { when } : {}), closed: play.status === "closed", stamp: `${play._id}:${play.revision}` }
}
export const moveOf = ({ _id: id, key, source, verdict, clockId, arcId, stepId, triggerId, unit, factId, delta, at, until, note, entryId, outcome, createdAt, active }: Omit<StoryMove, "id"> & { _id: string }): StoryMove => ({ id, key, source, verdict, clockId, arcId, stepId, triggerId, unit, factId, delta, at, until, note, entryId, outcome, createdAt, active })

/** Dentro de uma transação, uma leitura de cada vez: a sessão não aceita leituras simultâneas. */
async function readAll<T extends readonly unknown[]>(serial: boolean, tasks: readonly [...{ [K in keyof T]: () => Promise<T[K]> }]): Promise<T> {
    if (!serial) return (await Promise.all(tasks.map((task) => task()))) as unknown as T
    const rows: unknown[] = []
    for (const task of tasks) rows.push(await task())
    return rows as unknown as T
}

/** O texto de agora já foi relido diante do mesmo gatilho e não serviu. Enquanto a releitura não termina, a decisão continua de pé. */
async function unmatchedOf(campaignId: string, moves: readonly StoryMoveDoc[], clocks: StoryInput["clocks"], hits: readonly TriggerDoc[], session?: ClientSession): Promise<StoryInput["readings"]["unmatched"]> {
    const pair = (row: { triggerId: string | null; factId: string | null }) => `${row.triggerId}:${row.factId}`
    const matched = new Set(hits.map(pair))
    const asked = new Set(clocks.flatMap((clock) => clock.triggers.flatMap((trigger) => (trigger.kind === "fact" ? [triggerStamp(trigger)] : []))))
    const open = moves.flatMap(({ active, verdict, triggerId, factId, read }) => (active && verdict === "accepted" && triggerId && factId && read && asked.has(read.trigger) && !matched.has(pair({ triggerId, factId })) ? [{ triggerId, factId, read }] : []))
    if (!open.length) return []
    const ids = [...new Set(open.map((row) => row.factId))]
    const seen = new Map((await arcReadings().find({ campaignId, kind: "seen", factId: { $in: ids } }, { session }).toArray()).flatMap((row) => (row.kind === "seen" ? [[row.factId, row] as const] : [])))
    const rows = await JournalEntries.find({ campaignId, deletedAt: null, happened: true, _id: { $in: ids } }).select({ "draft.title": 1, "draft.body": 1 }).session(session ?? null).lean<{ _id: unknown; draft: { title: string; body: string } }[]>()
    const texts = new Map(rows.map((row) => [String(row._id), factStamp(row.draft.title, row.draft.body)]))
    return open.flatMap(({ triggerId, factId, read }) => {
        const last = seen.get(factId)
        return last && last.stamp !== read.fact && last.stamp === texts.get(factId) && last.triggers.includes(read.trigger) ? [{ triggerId, factId }] : []
    })
}

export async function loadStory(campaignId: string, session?: ClientSession): Promise<Story> {
    const [doc, time, spans, dates, clockRows, moves, facts, played, readings] = await readAll(Boolean(session), [
        () => CampaignPlans.findOne({ campaignId }).session(session ?? null).lean<CampaignPlanDoc>().exec(),
        () => storyTimes().findOne({ _id: campaignId }, { session }),
        () => timeSpans().find({ campaignId }, { session }).sort({ order: 1 }).toArray(),
        () => storyDates().find({ campaignId }, { session }).sort({ start: 1, _id: 1 }).toArray(),
        () => clocks().find({ campaignId }, { session }).sort({ createdAt: 1, _id: 1 }).toArray(),
        () => storyMoves().find({ campaignId }, { session }).sort({ createdAt: 1, _id: 1 }).toArray(),
        () => JournalEntries.find({ campaignId, deletedAt: null, happened: true }).select({ "draft.title": 1, createdAt: 1, revision: 1 }).sort({ _id: 1 }).session(session ?? null).lean<{ _id: unknown; draft: { title: string }; createdAt: Date; revision: number }[]>().exec(),
        () => plays().find({ campaignId }, { session, projection: { title: 1, startedAt: 1, endedAt: 1, when: 1, status: 1, revision: 1, recordings: 1 } }).sort({ startedAt: 1, _id: 1 }).toArray(),
        () => arcReadings().find({ campaignId, kind: { $ne: "seen" } }, { session }).toArray(),
    ])
    const clockList = clockRows.map(({ _id: id, arcId, title, note, segments, effect, deadline, triggers, revision, createdAt }) => ({ id, arcId, title, note, segments, effect, deadline, triggers, revision, createdAt }))
    const triggers = readings.flatMap((row) => (row.kind === "trigger" ? [row] : []))
    const unmatched = await unmatchedOf(campaignId, moves, clockList, triggers, session)
    const ended = new Map(played.map((play) => [play._id, play.endedAt ?? play.startedAt]))
    return {
        campaignId,
        plan: { content: contentOf(doc), revision: doc?.revision ?? 0 },
        time: { calendar: time?.calendar ?? null, revision: time?.revision ?? 0, seq: time?.seq ?? 0 },
        spans: spans.map((row): TimeSpan => ({ ...idOf(row), playedAt: ended.get(row.playId ?? "") ?? null })),
        dates: dates.map(({ _id: id, title, start, end, certainty, note, entryId, nodeId, revision }) => ({ id, title, start, end, certainty, note, entryId, nodeId, revision })),
        clocks: clockList,
        moves: moves.map(moveOf),
        facts: new Map(facts.map((row) => [String(row._id), { id: String(row._id), title: row.draft.title, createdAt: row.createdAt.getTime(), revision: row.revision }])),
        plays: played.map(playRow),
        readings: {
            times: readings.flatMap((row) => (row.kind === "time" && !row.none ? [row] : [])),
            triggers,
            unmatched,
            ideas: readings.flatMap((row) => (row.kind === "ideas" ? [row] : [])),
        },
        revisions: stampOf(facts.map((row) => [String(row._id), row.revision])),
    }
}

/** Gatilhos por fato que a IA ainda precisa procurar: os dos relógios que não completaram. O texto entra na chave: mudá-lo pede outra leitura. */
export const triggerStamp = (trigger: { id: string; text: string }) => `${trigger.id}:${stampOf(trigger.text)}`
/** Resumo barato do que a IA leria. Se não mudou desde a última leitura, não há nada de novo. */
export const readingHash = ({ revisions, plays, clocks }: Pick<Story, "revisions" | "plays" | "clocks">) =>
    stampOf(revisions, plays.flatMap((play) => (play.closed ? [play.stamp] : [])), clocks.flatMap((clock) => clock.triggers.flatMap((trigger) => (trigger.kind === "fact" ? [triggerStamp(trigger)] : []))))
export const hasReading = ({ facts, plays, clocks }: Pick<Story, "facts" | "plays" | "clocks">) => plays.some((play) => play.closed) || (facts.size > 0 && clocks.some((clock) => clock.triggers.some((trigger) => trigger.kind === "fact")))

/**
 * As propostas com a versão do que o mestre vê: a proposta, a evidência e tudo o que entra na conta do relógio. A `key` diz qual é a
 * decisão e não muda; a versão diz se ela ainda é a mesma que ele conferiu, sozinha ou junto com outras. A data vai por extenso, como ele a
 * lê e como entra no diário: outro calendário muda a data sem mudar a hora.
 */
export function openProposals(story: Story): ProposalDto[] {
    return propose(story).map((row) => {
        const clock = story.clocks.find(({ id }) => id === row.clockId)
        const span = story.spans.find(({ playId }) => playId === row.playId)
        const basis = clock ? [clock.segments, decidedEvents(clock, story.moves), completionEffects(clock, story.clocks)] : [span ? spanVersion(span.id, span.revision) : null]
        return { ...row, version: stampOf(row, storyDate(story.time.calendar, row.at), basis, story.facts.get(row.factId ?? "")?.revision ?? null) }
    })
}

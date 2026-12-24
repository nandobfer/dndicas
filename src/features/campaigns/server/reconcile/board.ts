import type { ClientSession } from "mongoose"
import { marksOf } from "../../chapters/preview"
import { CampaignModel } from "../../models"
import { chapterParts } from "../../models/chapters"
import { encounters } from "../../models/encounters"
import type { CampaignPlanDoc } from "../../models/plan"
import { plays } from "../../models/plays"
import { reconcileGuards, reconcileItems, type ReconcileGuardDoc, type ReconcileItemDoc } from "../../models/reconcile"
import { sessionBlocks, sessionPreps } from "../../models/session-prep"
import { cutLinks } from "../../reconcile/archive"
import { clashes, readFields, textsIn, type Fields } from "../../reconcile/patch"
import { targetsOf } from "../../reconcile/scope"
import type { Affects, Board, Cause, Table, Target } from "../../reconcile/types"
import { planDocOf } from "../chapters/round"
import { floorsOf } from "../floors/access"
import { sha256 } from "../materials/job"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { planTree } from "../../plan/tree"

/** A preparação e a mesa como estão agora (DND-134). A mesma leitura serve à tela e, dentro da transação, a quem grava. */

export const digest = (...parts: unknown[]) => sha256(JSON.stringify(parts)).slice(0, 16)
export const rowId = (campaignId: string, targetId: string) => `${campaignId}:${targetId}`

async function loadTable(campaignId: string, session?: ClientSession): Promise<Table> {
    const list = await plays().find({ campaignId }, { session, projection: { sessionId: 1, status: 1, scenes: 1, clues: 1, current: 1 } }).sort({ startedAt: 1, _id: 1 }).toArray()
    const started = await encounters().find({ campaignId, started: { $ne: null } }, { session, projection: { _id: 1 } }).toArray()
    const campaign = await CampaignModel.findById(campaignId).select("table").session(session ?? null).lean()
    const done = new Set<string>()
    const skipped = new Set<string>()
    const postponed = new Set<string>()
    for (const { scenes } of list)
        for (const [id, { mark }] of Object.entries(scenes)) {
            if (mark === "done") done.add(id)
            // Vale a última partida que falou da cena.
            if (mark === "skipped") skipped.add(id)
            else skipped.delete(id)
            if (mark === "postponed") postponed.add(id)
            else postponed.delete(id)
        }
    return {
        done,
        skipped,
        postponed,
        started: new Set(list.flatMap((play) => play.sessionId ?? [])),
        found: new Set(list.flatMap((play) => Object.entries(play.clues).flatMap(([id, { found }]) => (found ? [id] : [])))),
        current: list.find((play) => play.status === "open")?.current.sceneId ?? null,
        published: new Set(campaign ? floorsOf(campaign).map((floor) => String(floor.sceneId)) : []),
        fighting: new Set(started.map((row) => row._id)),
    }
}

export interface Loaded {
    doc: CampaignPlanDoc | null
    board: Board
    targets: Map<string, Target>
    guards: Map<string, ReconcileGuardDoc>
    items: Map<string, ReconcileItemDoc>
}
export async function loadBoard(campaignId: string, session?: ClientSession): Promise<Loaded> {
    // Uma de cada vez: dentro da transação, a sessão não aceita leituras simultâneas.
    const doc = await planDocOf(campaignId, session)
    const content = contentOf(doc)
    const rows = await sessionBlocks().find({ campaignId }, { session }).sort({ order: 1, _id: 1 }).toArray()
    const lived = await livedEntries(campaignId, content, session)
    const table = await loadTable(campaignId, session)
    const parts = await chapterParts().find({ campaignId }, { session, projection: { chapterId: 1, locked: 1, last: 1, edit: 1 } }).toArray()
    const preps = await sessionPreps().find({ campaignId }, { session, projection: { wrote: 1 } }).toArray()
    const guards = new Map((await reconcileGuards().find({ campaignId }, { session }).toArray()).map((row) => [row.targetId, row]))
    const items = new Map((await reconcileItems().find({ campaignId }, { session }).toArray()).map((row) => [row.targetId, row]))

    const marks = new Map([...new Set(parts.map((part) => part.chapterId))].flatMap((id) => (content.nodes.some((node) => node.id === id) ? [...marksOf(content, id)] : [])))
    const nodes = new Map(content.nodes.map((node) => [node.id, node]))
    const machine = new Set([
        ...parts.flatMap((part) => (part.edit === null && part.last !== null && part.last === marks.get(part._id) ? [part._id] : [])),
        ...preps.flatMap((prep) => (prep.wrote ?? []).flatMap(({ id, title, summary }) => (nodes.get(id)?.title === title && nodes.get(id)?.summary === summary ? [id] : []))),
    ])
    const board: Board = {
        content,
        blocks: rows.map(({ _id, campaignId: _campaign, updatedAt: _updated, ...block }) => ({ id: _id, ...block })),
        lived,
        table,
        locked: new Set(parts.flatMap((part) => (part.locked ? [part._id] : []))),
        machine,
        protected: new Set([...guards.values()].flatMap((row) => (row.protected ? [row.targetId] : []))),
    }
    return { doc, board, targets: targetsOf(board), guards, items }
}

/** Um item ajustável com o que está pendente nele e a proposta, se houver. */
export interface View {
    target: Target
    now: Fields
    pending: Cause[]
    /** Causas de agora que o mestre já conferiu e manteve. */
    kept: Cause[]
    guard: ReconcileGuardDoc | undefined
    item: ReconcileItemDoc | undefined
    /** O que aconteceu mudou desde a proposta. */
    outdated: boolean
    clashes: string[]
    /** Ao arquivar, o que sai junto e as ligações cortadas, resumidos. */
    takes: string | null
    /** O que sai junto mudou depois de o mestre aceitar: a proposta volta a pedir conferência. */
    reopened: boolean
    /** Tudo o que o mestre viu dele: decidir sobre outra coisa é recusado. */
    stamp: string
}
export const nextOf = ({ edit, fields }: Pick<ReconcileItemDoc, "edit" | "fields">): Fields => edit ?? fields
/** Escrito pelo mestre, ou uma cena que levaria junto algo escrito por ele: só entra se aceito um a um. */
export const isMine = ({ target, item }: Pick<View, "target" | "item">, targets: ReadonlyMap<string, Target>) =>
    target.mine || (item?.action === "archive" && target.kind === "node" && [...targets.values()].some((row) => row.scene?.id === target.id && row.mine))
const marksIn = (causes: readonly Cause[]) => causes.map((row) => row.mark).sort()
/** Um pedido do mestre (DND-143) pode trocar as ligações do item; o que aconteceu só pede texto, e uma ligação que muda não refaz a leitura paga. */
export const REQUEST = "request:"
export const isAsked = ({ pending }: Pick<View, "pending">) => pending.some((cause) => cause.key.startsWith(REQUEST))
export const inputOf = (view: Pick<View, "pending" | "now">) => digest(marksIn(view.pending), isAsked(view) ? view.now : textsIn(view.now))

/** O que arquivar este item leva: a cena com os itens e os trechos dela e o que apontava para ela, ou o trecho inteiro. */
export function takesOf({ content, blocks }: Pick<Board, "content" | "blocks">, { id, kind }: Pick<Target, "id" | "kind">): string {
    const carried = (keep: (block: Board["blocks"][number]) => boolean) => blocks.filter(keep).map(({ id, content, order, removed, locked }) => [id, content, order, removed, locked])
    if (kind !== "node") return digest(carried((block) => block.id === id))
    const nodes = planTree(content).subtreeOf(id)
    // A posição no plano muda quando outra cena sai; o que é levado continua o mesmo.
    return digest(nodes.map(({ order: _order, ...node }) => node), carried((block) => block.sceneId === id), cutLinks(content, new Set(nodes.map((node) => node.id))))
}

export function viewOf(target: Target, causes: readonly Cause[], { board, guards, items }: Pick<Loaded, "board" | "guards" | "items">): View {
    const guard = guards.get(target.id)
    const settled = new Map((guard?.settled ?? []).map((row) => [row.mark, row.by]))
    const pending = causes.filter((row) => !settled.has(row.mark))
    const now = readFields(target.subject)
    const saved = items.get(target.id)
    // O que já foi aplicado é história: uma causa nova pede uma proposta nova.
    const live = saved?.state === "applied" ? undefined : saved
    const takes = live?.action === "archive" ? takesOf(board, target) : null
    const reopened = live?.state === "accepted" && takes !== null && live.takes !== takes
    const item = live && reopened ? { ...live, state: "open" as const } : live
    return {
        target,
        now,
        pending,
        kept: causes.filter((row) => settled.get(row.mark) === "kept"),
        guard,
        item,
        outdated: Boolean(item) && digest(marksIn(pending)) !== digest([...item!.marks].sort()),
        clashes: item ? clashes(item.base, now, nextOf(item)) : [],
        takes,
        reopened,
        stamp: digest(marksIn(pending), now, saved?.revision ?? 0, guard?.revision ?? 0, takes),
    }
}
export const viewsOf = (loaded: Pick<Loaded, "board" | "targets" | "guards" | "items">, { causes }: Pick<Affects, "causes">): Map<string, View> => new Map([...loaded.targets.values()].map((target) => [target.id, viewOf(target, causes.get(target.id) ?? [], loaded)]))

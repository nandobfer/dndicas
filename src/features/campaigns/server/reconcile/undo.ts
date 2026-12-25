import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { reconcileApplications, reconcileGuards, reconcileItems, reconcileShelf, type ReconcileApplicationDoc, type ReconcileChange, type ReconcileShelfDoc } from "../../models/reconcile"
import type { PlanCommand, PlanRequirement } from "../../plan/schema"
import { hasHappened } from "../../plan/view"
import { changedRequires, joinLinks, restoreCommands, type CutLinks } from "../../reconcile/archive"
import { HOLD_LABELS } from "../../reconcile/constants"
import type { ReconcileApplicationDto, UndoRowDto } from "../../reconcile/dto"
import { fieldLabels, isLink, linkRefs, readFields, rollback, sameFields, usable, writeBrief, writeNode, writeScript, type Fields } from "../../reconcile/patch"
import type { undoSchema } from "../../reconcile/schema"
import type { Board } from "../../reconcile/types"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { countItems, measurePreparation } from "../preparation-telemetry"
import { rewritten } from "../session-prep/edit"
import { existingEntries } from "../session-prep/versions"
import type { z } from "zod"
import { digest, loadBoard, rowId, type Loaded } from "./board"
import { reconcileConflict } from "./queue"
import { auditReconcile } from "./realtime"
import { aliveFor, missingItem, Writer, wrote, type Written } from "./write"

/** Desfazer uma aplicação (DND-134): só volta o que ainda está como ela deixou. O editado depois é escolha, e o que foi jogado não muda. */

interface Step {
    change: ReconcileChange
    /** Campos que voltam sozinhos. */
    back: Fields
    edited: UndoRowDto[]
    stuck: string | null
    /** O que o mestre vê resumido em `edited`, por inteiro: entra no `stamp`, para que uma mudança que não aparece no texto também peça conferência. */
    raw?: unknown
}
const GONE = "Não está mais na preparação"
/** Escolha de voltar uma dependência que o mestre mudou depois de arquivar. */
const REQUIRES = "requires:"
/** O que as cenas que voltam tinham de ligação, na aplicação inteira. */
const cutBy = (steps: readonly Pick<Step, "change" | "stuck">[], shelf: ReadonlyMap<string, ReconcileShelfDoc>): CutLinks => joinLinks(steps.flatMap(({ change, stuck }) => (change.type === "archived" && !stuck ? (shelf.get(change.targetId)?.links ?? []) : [])))

/** O que foi criado, para saber se alguém mexeu depois. */
export function addedStamp({ content, blocks }: Pick<Board, "content" | "blocks">, id: string): string | null {
    const node = content.nodes.find((row) => row.id === id)
    const own = node ? blocks.filter((block) => block.sceneId === id) : blocks.filter((block) => block.id === id && !block.removed)
    if (!node && !own.length) return null
    const inside = node ? content.nodes.filter((row) => row.parentId === id).map(({ order: _order, ...row }) => row) : []
    const { order: _order, ...rest } = node ?? { order: 0 }
    return digest(rest, inside, own.filter((block) => !block.removed).map((block) => [block.id, block.content]))
}

function stepOf(change: ReconcileChange, { board, targets }: Pick<Loaded, "board" | "targets">, shelf: ReadonlyMap<string, ReconcileShelfDoc>): Step {
    const step = (more: Partial<Step> = {}): Step => ({ change, back: {}, edited: [], stuck: null, ...more })
    const { targetId } = change
    const target = targets.get(targetId)
    const fixed = (id: string) => {
        const hold = targets.get(id)?.hold
        // Travar e proteger valem para a IA; desfazer é escolha do mestre.
        return hold && hold !== "locked" && hold !== "protected" ? HOLD_LABELS[hold] : null
    }
    const row = (id: string, label: string, before: string, after: string, now: string): UndoRowDto => ({ id: `${targetId}:${id}`, title: change.title, label, before, after, now })
    switch (change.type) {
        case "settled":
            return step()
        case "text": {
            if (!target) return step({ stuck: GONE })
            const now = readFields(target.subject)
            const { back, edited } = rollback(change.before, change.after, now)
            if (!Object.keys(back).length && !edited.length) return step()
            const held = fixed(targetId)
            if (held) return step({ stuck: held })
            const labels = fieldLabels(target.subject)
            return step({ back, edited: edited.map((key) => row(key, labels[key] ?? "Texto", change.before[key]!, change.after[key]!, now[key]!)) })
        }
        case "removed": {
            const block = board.blocks.find((entry) => entry.id === targetId)
            const place = block?.sceneId ?? block?.sessionId ?? ""
            if (!block || !board.content.nodes.some((node) => node.id === place)) return step({ stuck: "O lugar onde estava não existe mais" })
            return step({ stuck: block.removed ? fixed(place) : null })
        }
        case "archived": {
            if (board.content.nodes.some((node) => node.id === targetId)) return step()
            const saved = shelf.get(targetId)
            const parent = board.content.nodes.find((node) => node.id === saved?.nodes[0]?.parentId)
            if (!saved || !parent) return step({ stuck: "O lugar onde estava não existe mais" })
            return step({ stuck: hasHappened(parent, board.lived) ? HOLD_LABELS.played : null })
        }
        case "added": {
            const stamp = addedStamp(board, targetId)
            if (!stamp) return step()
            const held = fixed(targetId)
            if (held) return step({ stuck: held })
            return step({ raw: stamp, edited: stamp === change.stamp ? [] : [row("*", change.what === "scene" ? "Cena reaproveitada" : "Encontro reaproveitado", "", "", "Mudou depois de ser reaproveitado. Desfazer remove também essas mudanças.")] })
        }
    }
}

export interface UndoPlan {
    steps: Step[]
    stamp: string
}
export function undoPlan(doc: Pick<ReconcileApplicationDoc, "_id" | "changes">, loaded: Pick<Loaded, "board" | "targets">, shelf: ReadonlyMap<string, ReconcileShelfDoc>): UndoPlan {
    const first = doc.changes.map((change) => stepOf(change, loaded, shelf))
    // Mudado e arquivado na mesma aplicação: o texto volta junto com a cena, que já traz o de antes.
    const coming = new Set(first.flatMap(({ change, stuck }) => (change.type === "archived" && !stuck ? (shelf.get(change.targetId)?.nodes ?? []).map((node) => node.id) : [])))
    const links = cutBy(first, shelf)
    const names = new Map([...loaded.board.content.nodes, ...[...shelf.values()].flatMap((row) => row.nodes)].map((node) => [node.id, node.title]))
    const said = (groups: readonly PlanRequirement[]) => groups.map((group) => `${group.mode === "any" ? "Qualquer um de" : "Todos de"}: ${group.nodeIds.map((id) => names.get(id) ?? "item removido").join(", ")}`).join(". ") || "Nenhuma"
    const back = new Set([...loaded.board.content.nodes.map((node) => node.id), ...coming])
    // A dependência pode ser de duas cenas que voltam: ela aparece uma vez, na primeira.
    const holder = first.find(({ change, stuck }) => change.type === "archived" && !stuck && coming.has(change.targetId))
    const moved = changedRequires(loaded.board.content, links, back)
    const relinked = moved.map(({ node, before, after }): UndoRowDto => ({ id: `${REQUIRES}${node.id}`, title: node.title, label: "Dependências", before: said(before), after: said(after), now: said(node.requires) }))
    const steps = first.map((step) => {
        if (step === holder) return { ...step, edited: relinked, raw: moved.map(({ node, before, after }) => [node.id, before, after, node.requires]) }
        const id = step.change.targetId
        const block = loaded.board.blocks.find((row) => row.id === id)
        return step.stuck && step.change.type !== "archived" && (coming.has(id) || coming.has(block?.sceneId ?? "")) ? { ...step, stuck: null } : step
    })
    return { steps, stamp: digest(doc._id, steps.map(({ change, back, edited, stuck, raw }) => [change.targetId, change.type, back, edited, stuck, raw ?? null])) }
}
const willChange = ({ change, back, stuck, edited }: Step, { board }: Pick<Loaded, "board">) => {
    if (stuck) return false
    if (change.type === "text") return Object.keys(back).length > 0
    if (change.type === "archived") return !board.content.nodes.some((node) => node.id === change.targetId)
    if (change.type === "removed") return Boolean(board.blocks.find((row) => row.id === change.targetId)?.removed)
    return change.type === "settled" || (!edited.length && addedStamp(board, change.targetId) !== null)
}
export function undoDto(doc: ReconcileApplicationDoc, loaded: Loaded, shelf: ReadonlyMap<string, ReconcileShelfDoc>): ReconcileApplicationDto["undo"] {
    if (doc.undone) return null
    const { steps, stamp } = undoPlan(doc, loaded, shelf)
    return {
        stamp,
        back: steps.filter((step) => willChange(step, loaded)).length,
        edited: steps.flatMap((step) => (step.stuck ? [] : step.edited)),
        stuck: steps.flatMap(({ change, stuck }) => (stuck ? [{ id: change.targetId, title: change.title, why: stuck }] : [])),
    }
}

export const shelfOf = async (campaignId: string, session?: ClientSession) => new Map((await reconcileShelf().find({ campaignId }, { session }).toArray()).map((row) => [row._id, row]))

export async function undoApplication(master: Master, id: string, operation: string, input: z.output<typeof undoSchema>) {
    const done = await measurePreparation("reconcile.undo", () => undo(master, id, operation, input), { skip: (value) => !value })
    if (!done) return
    countItems("reconcile", "kept", done.left)
    await wrote(done.viewer, done.written)
}

async function undo(master: Master, id: string, operation: string, { stamp, overwrite }: z.output<typeof undoSchema>) {
    const { campaignId, userId } = master
    const chosen = new Set(overwrite)
    return ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await reconcileApplications().findOne({ _id: id, campaignId }, { session })
        if (!doc) throw missingItem("Esta aplicação não existe mais.")
        if (doc.undone?.operation === operation) return null
        if (doc.undone) throw new DomainError(409, "Esta aplicação já foi desfeita.", "INVALID_STATE")
        const shelf = await shelfOf(campaignId, session)
        const loaded = await loadBoard(campaignId, session)
        const { steps, stamp: current } = undoPlan(doc, loaded, shelf)
        if (current !== stamp) throw reconcileConflict()
        const left = new Set<string>(steps.flatMap(({ change, stuck, edited }) => (stuck ? [change.targetId] : edited.flatMap((row) => (chosen.has(row.id) ? [] : [row.id])))))
        const written = await revert(new Writer(viewer, session, operation, "auto"), loaded, steps, shelf, chosen)
        const back = steps.flatMap(({ change, stuck, edited, back }) => (stuck || (change.type !== "settled" && change.type !== "archived" && !Object.keys(back).length && edited.length > 0 && !edited.some((row) => chosen.has(row.id))) ? [] : [change.targetId]))
        const ids = back.map((targetId) => rowId(campaignId, targetId))
        const at = Date.now()
        // O que voltou pede revisão de novo; o que ficou continua resolvido.
        await reconcileGuards().updateMany({ _id: { $in: ids } }, { $pull: { settled: { application: id } }, $inc: { revision: 1 }, $set: { updatedAt: at } }, { session })
        await reconcileItems().updateMany({ _id: { $in: ids }, application: id, state: "applied" }, { $set: { state: "open", updatedAt: at }, $unset: { application: 1 }, $inc: { revision: 1 } }, { session })
        await reconcileApplications().updateOne({ _id: id }, { $set: { undone: { at, operation, left: [...left] } } }, { session })
        await auditReconcile(userId, campaignId, { action: "desfazer", ficaram: left.size }, session)
        return { viewer, written, left: left.size }
    })
}

async function revert(writer: Writer, { board }: Loaded, steps: readonly Step[], shelf: ReadonlyMap<string, ReconcileShelfDoc>, chosen: ReadonlySet<string>): Promise<Written> {
    const { viewer, session } = writer
    const { campaignId } = viewer
    const { content } = board
    const sessionOf = (nodeId: string | null | undefined): string | null => {
        const node = content.nodes.find((row) => row.id === nodeId)
        return node?.kind === "session" ? node.id : node?.parentId ? sessionOf(node.parentId) : null
    }
    const commands: PlanCommand[] = []
    const updates = new Map<string, Extract<PlanCommand, { type: "update" }>["changes"]>()
    const archived = steps.filter(({ change, stuck }) => change.type === "archived" && !stuck && !content.nodes.some((node) => node.id === change.targetId))
    const coming = new Set(archived.flatMap(({ change }) => shelf.get(change.targetId)!.nodes.map((node) => node.id)))
    const texts = new Map(steps.flatMap(({ change }) => (change.type === "text" ? [[change.targetId, change] as const] : [])))

    // Uma ligação com um registro já excluído não tem para onde voltar: ela fica como está, e o texto volta.
    const cited = steps.flatMap(({ change }) => (change.type === "text" ? linkRefs(change.before).flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])) : []))
    const alive = await existingEntries(campaignId, [...new Set(cited)], session)
    const lost = (key: string, value: string) => isLink(key) && linkRefs({ [key]: value }).some((ref) => ref.type === "entry" && !alive.has(ref.id))

    for (const { change, back, edited, stuck } of steps) {
        const { targetId } = change
        if (stuck || change.type === "settled" || change.type === "archived") continue
        const block = board.blocks.find((row) => row.id === targetId)
        // O texto de uma cena que volta agora é tratado com ela.
        if (coming.has(targetId) || coming.has(block?.sceneId ?? "")) continue
        if (change.type === "text") {
            const wanted = { ...back, ...Object.fromEntries(edited.flatMap((row) => (chosen.has(row.id) ? [[row.id.slice(targetId.length + 1), row.before]] : []))) }
            const fields = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => !lost(key, value)))
            if (!Object.keys(fields).length) continue
            const node = content.nodes.find((row) => row.id === targetId || row.brief.some((part) => part.id === targetId))
            if (change.kind === "script") {
                const next = writeScript(block!.content, fields)
                if (!next) throw reconcileConflict()
                await writer.swap(sessionOf(block!.sceneId ?? block!.sessionId)!, targetId, async (row, editing) => {
                    const written = await rewritten(editing, row, next)
                    // Tudo voltou: o trecho é o de antes, até na marca de quem o escreveu.
                    const whole = sameFields({ ...readFields({ kind: "script", content: next }), ...change.before }, readFields({ kind: "script", content: next }))
                    return whole && change.was && !edited.length ? { ...written, ...change.was } : written
                })
            } else if (!node) throw reconcileConflict()
            else if (change.kind === "node") {
                const next = writeNode(node, fields)
                if (!next) throw reconcileConflict()
                updates.set(node.id, { ...updates.get(node.id), ...next })
            } else {
                const part = node.brief.find((row) => row.id === targetId)!
                const next = writeBrief(part, fields)
                if (!next) throw reconcileConflict()
                updates.set(node.id, { ...updates.get(node.id), brief: (updates.get(node.id)?.brief ?? node.brief).map((row) => (row.id === targetId ? next : row)) })
            }
        } else if (change.type === "removed") {
            if (block?.removed) {
                await writer.swap(sessionOf(block.sceneId ?? block.sessionId)!, targetId, (row) => ({ ...row, ...change.was, removed: false }))
                await reconcileShelf().deleteOne({ _id: targetId, campaignId }, { session })
            }
        } else if (!edited.length || edited.some((row) => chosen.has(row.id))) {
            if (content.nodes.some((node) => node.id === targetId)) {
                await writer.script(change.placeId)
                commands.push({ type: "remove", id: targetId })
            } else if (block && !block.removed) await writer.swap(change.placeId, targetId, (row) => ({ ...row, removed: true, suggestion: null }))
        }
    }
    commands.unshift(...[...updates].map(([id, changes]): PlanCommand => ({ type: "update", id, changes })))

    // Todas juntas: uma cena arquivada pode depender de outra, e um item, de duas delas. Na ordem do plano, cada uma volta ao seu lugar.
    const returning = archived.map(({ change }) => shelf.get(change.targetId)!).sort((a, b) => a.nodes[0]!.order - b.nodes[0]!.order)
    if (returning.length) {
        const nodes = returning.flatMap((saved) => saved.nodes).map((node) => {
            const text = texts.get(node.id)
            const fields = text && usable({ kind: "node", node }, text.before)
            return fields ? { ...node, ...writeNode(node, fields)! } : node
        })
        const now = { ...content, nodes: content.nodes.map((node) => (updates.has(node.id) ? ({ ...node, ...updates.get(node.id) } as typeof node) : node)) }
        const overwrite = new Set([...chosen].flatMap((id) => (id.startsWith(REQUIRES) ? [id.slice(REQUIRES.length)] : [])))
        commands.push(...restoreCommands(now, nodes, cutBy(archived, shelf), await aliveFor(campaignId, nodes, session), overwrite))
    }
    for (const saved of returning) {
        // Os trechos continuaram no banco, ligados à cena: aqui só voltam os que faltarem e o texto que a aplicação tinha mudado.
        const sessionId = sessionOf(saved.nodes[0]!.parentId)
        if (sessionId) {
            const script = await writer.script(sessionId)
            script.blocks = [
                ...script.blocks,
                ...saved.blocks.map((block) => {
                    const text = texts.get(block.id)
                    const was = steps.find((row) => row.change.targetId === block.id && row.change.type === "removed")?.change
                    const next = text ? writeScript(block.content, text.before) : null
                    // A revisão anda para a frente: uma janela aberta antes não grava por cima.
                    return { ...block, revision: block.revision + 2, ...(next ? { content: next, ...text?.was } : {}), ...(was?.type === "removed" ? { ...was.was, removed: false } : {}) }
                }),
            ]
        }
        await reconcileShelf().deleteOne({ _id: saved._id, campaignId }, { session })
    }
    return writer.save(commands)
}

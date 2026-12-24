import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { JournalEntries } from "../../models/journal"
import { rewardMoves, rewards, type RewardChange, type RewardDoc, type RewardLine, type RewardMoveDoc } from "../../models/rewards"
import { COINS_LINE } from "../../rewards/constants"
import { fits, give, hasCoins, isEmpty, lineKey, linesOf, listNames, remainingOf, take, type Amount } from "../../rewards/rules"
import type { DeliverInput, TransferInput } from "../../rewards/schema"
import type { PrepRef } from "../../session-prep/schema"
import { queuePlayAnalysis } from "../analysis/worker"
import { refreshCombat } from "../combat-refresh"
import { ownerTransaction } from "../journal/entries"
import type { EntryChange } from "../journal/publication"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { notifyPlay } from "../plays/realtime"
import { notifySheet } from "../preparation"
import { blockMissing } from "../session-prep/access"
import { recordsChanged } from "../world/links"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { followHolder, openPlay, recordFact, withdrawFact } from "./history"
import { auditReward, notifyReceived, notifyRewards } from "./realtime"
import { rewardBlocks } from "./script"
import { addItem, addSheetCoins, itemFields, loadSheets, receiversOf, sheetName, takeFromSheet, type Sheet } from "./sheet"
import { requirePlayable } from "../adventures/playable"

/**
 * Entregar, transferir e desfazer (DND-138). Ficha, posse, registro no diário, fato da partida e lançamento são gravados juntos ou não
 * são gravados. Repetir o pedido (`X-Operation`) não faz nada de novo.
 */

const conflict = () => new DomainError(409, "Esta recompensa mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
const absent = () => new DomainError(409, "Um dos personagens não está mais na mesa. Confira o grupo e tente de novo.", "CHARACTER_GONE")
const taken = (line: string, holders: readonly { name: string }[]) =>
    new DomainError(409, holders.length ? `“${line}” já foi entregue. Está com ${listNames(holders.map((row) => row.name))}.` : `Não há tudo isso de “${line}” para entregar.`, "REWARD_TAKEN")
/** Nestes dois, a tela oferece "Corrigir só o registro". */
const spent = (name: string, what: string) => new DomainError(409, `${name} não tem mais tudo isso na ficha (${what}). A ficha não foi alterada.`, "SHEET_SHORT")
const retired = (name: string, what: string) => new DomainError(409, `A ficha de ${name} não está mais na mesa para receber “${what}” de volta. Nada foi alterado.`, "SHEET_SHORT")

interface Work {
    viewer: JournalViewer
    session: ClientSession
    doc: RewardDoc
    move: Pick<RewardMoveDoc, "kind" | "changes" | "recordOnly" | "undoes">
    sheets: Map<string, Sheet>
}
interface Outcome {
    viewer: JournalViewer
    /** Nulo: o pedido já tinha sido atendido. */
    done: { blockId: string; kind: RewardMoveDoc["kind"]; lines: number; sheets: { id: string; memberId: string; revision: number }[]; received: string[]; entries: EntryChange[]; played: boolean; reread: string | null } | null
}

const fresh = (campaignId: string, sessionId: string, blockId: string): RewardDoc => ({ _id: blockId, campaignId, sessionId, sceneId: null, title: "", recipients: [], lines: {}, revision: 0, updatedAt: 0 })

async function run(master: Master, operation: string, fn: (viewer: JournalViewer, session: ClientSession) => Promise<Work>): Promise<void> {
    const { viewer, done } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session): Promise<Outcome> => {
        requirePlayable(viewer)
        const { campaignId } = viewer
        if (await rewardMoves().findOne({ campaignId, operation }, { session, projection: { _id: 1 } })) return { viewer, done: null }
        const { doc, move, sheets } = await fn(viewer, session)
        const lines = new Set(move.changes.map((change) => change.lineId))
        const entries: EntryChange[] = []
        for (const id of lines) {
            const change = await followHolder(viewer, doc.lines[id]!, session)
            if (change) entries.push(change)
        }
        const saved: { id: string; memberId: string; revision: number }[] = []
        for (const sheet of sheets.values()) {
            if (!sheet.isModified()) continue
            sheet.revision++
            sheet.updatedBy = viewer.userId
            await sheet.save({ session })
            saved.push({ id: String(sheet._id), memberId: sheet.memberId, revision: sheet.revision })
        }
        const undone = move.undoes ? await rewardMoves().findOne({ _id: move.undoes, campaignId }, { session }) : null
        // Um prêmio de outra sessão não entra no Registro da partida em andamento.
        const play = move.undoes ? null : await openPlay(campaignId, session)
        const note = await recordFact(play?.sessionId === doc.sessionId ? play : null, doc.title, move.changes, session)
        const reread = await withdrawFact(campaignId, undone?.note ?? null, session)
        const _id = randomUUID()
        await rewardMoves().insertOne({ _id, campaignId, operation, blockId: doc._id, sessionId: doc.sessionId, title: doc.title, ...move, note, by: viewer.userId, at: Date.now() }, { session })
        if (undone) await rewardMoves().updateOne({ _id: undone._id }, { $set: { undoneBy: _id } }, { session })
        await store(doc, session)
        const got = new Set(move.undoes ? [] : move.changes.flatMap((change) => change.to?.characterId ?? []))
        return { viewer, done: { blockId: doc._id, kind: move.kind, lines: lines.size, sheets: saved, received: saved.flatMap((sheet) => (got.has(sheet.id) ? [sheet.memberId] : [])), entries, played: !!(note || reread), reread } }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? conflict() : error
    })
    if (!done) return
    const { campaignId, ownerId, userId } = viewer
    await auditReward(userId, done.blockId, { campaignId, action: done.kind, lines: done.lines, characters: done.sheets.map((sheet) => sheet.id) })
    for (const sheet of done.sheets) await recordAudit({ userId, entidade: "PersonagemCampanha", entidadeId: sheet.id, acao: "ATUALIZAR", depois: { campaignId, operation: `recompensa ${done.kind}`, revision: sheet.revision } })
    if (done.entries.length) await recordsChanged({ campaignId, ownerId, userId }, { changes: done.entries, action: "acompanhar" })
    if (done.sheets.length) {
        refreshCombat(campaignId)
        await notifySheet(campaignId, ownerId, "characters", done.sheets.map((sheet) => sheet.memberId))
    }
    await notifyReceived(campaignId, ownerId, [...new Set(done.received)])
    if (done.played) await notifyPlay(campaignId, ownerId)
    if (done.reread) await queuePlayAnalysis(done.reread).catch(() => logger.warn({ play: done.reread }, "Fila da análise pendente."))
    await notifyRewards(campaignId, ownerId)
}
async function store(doc: RewardDoc, session: ClientSession) {
    const { _id, revision, ...fields } = doc
    if (!revision) return void (await rewards().insertOne({ _id, ...fields, revision: 1, updatedAt: Date.now() }, { session }))
    const updated = await rewards().updateOne({ _id, campaignId: doc.campaignId, revision }, { $set: { ...fields, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    if (!updated.modifiedCount) throw conflict()
}

/** O item do catálogo de onde vêm imagem e armadura: o do trecho ou o que o registro do diário cita. */
async function catalogOf(campaignId: string, ref: PrepRef | null, session: ClientSession): Promise<string | null> {
    if (!ref) return null
    if (ref.type === "catalog") return ref.kind === "item" ? ref.id : null
    const row = await JournalEntries.findOne({ campaignId, _id: ref.id, deletedAt: null }).select({ "draft.catalog": 1 }).session(session).lean()
    return row?.draft.catalog?.kind === "item" ? row.draft.catalog.id : null
}

async function plannedBlock(campaignId: string, sessionId: string, blockId: string, session: ClientSession) {
    const { blocks } = await rewardBlocks(campaignId, sessionId, await openPlay(campaignId, session), session)
    const block = blocks.find((row) => row.id === blockId)
    if (!block) throw blockMissing()
    return block
}

export const deliver = (master: Master, blockId: string, revision: number, operation: string, input: DeliverInput) =>
    run(master, operation, async (viewer, session) => {
        const { campaignId } = viewer
        const block = await plannedBlock(campaignId, input.sessionId, blockId, session)
        const doc = (await rewards().findOne({ _id: blockId, campaignId }, { session })) ?? fresh(campaignId, input.sessionId, blockId)
        const planned = linesOf(block.content).map((line) => ({ ...line, id: lineKey(doc.lines, line) }))
        const wanted = input.shares.flatMap(({ characterId, items, coins }) => [
            ...items.map(({ id, count }) => ({ characterId, id, amount: { count, coins: null } as Amount })),
            ...(hasCoins(coins) ? [{ characterId, id: COINS_LINE, amount: { count: 0, coins } as Amount }] : []),
        ])
        if (!wanted.length) throw new DomainError(400, "Escolha o que entregar.", "REWARD_EMPTY")
        const lines = planned.filter((line) => wanted.some((row) => row.id === line.id))
        if (wanted.some((row) => !lines.some((line) => line.id === row.id))) throw blockMissing()
        // O saldo antes da revisão: quem chegou depois lê com quem o prêmio já está.
        for (const line of lines) {
            const holdings = doc.lines[line.id]?.holdings ?? []
            const rows = wanted.filter((row) => row.id === line.id)
            // O prêmio narrativo é do grupo todo: cada um o recebe uma vez.
            if (line.type === "narrative") {
                const again = holdings.filter((held) => rows.some((row) => row.characterId === held.characterId))
                if (again.length) throw taken(line.name, again)
                continue
            }
            let left = remainingOf(line, holdings)
            for (const { amount } of rows) {
                if (!fits(amount, left)) throw taken(line.name, holdings)
                left = remainingOf(left, [{ characterId: "", name: "", rowId: null, ...amount }])
            }
        }
        if (doc.revision !== revision) throw conflict()
        const sheets = await loadSheets(campaignId, wanted.map((row) => row.characterId), session)
        const receivers = await receiversOf(campaignId, sheets, session)
        const changes: RewardChange[] = []
        doc.title = block.content.title
        doc.sceneId = block.sceneId
        doc.sessionId = input.sessionId
        for (const line of lines) {
            const custom = input.names[line.id]
            const name = custom ?? line.name
            const kept = (doc.lines[line.id] ??= { name: line.name, type: line.type, ref: line.ref, holdings: [] })
            // Enquanto alguém o tem, o prêmio segue ligado ao registro com que foi entregue: é nele que "Com quem está" se desfaz.
            const linked = kept.holdings.length ? kept.ref : null
            if (!linked && kept.ref?.id !== line.ref?.id) kept.holder = undefined
            Object.assign(kept, { name: line.name, type: line.type, ref: linked ?? line.ref })
            const fields = line.coins || line.type === "narrative" ? null : await itemFields(name, custom && custom !== line.name ? null : await catalogOf(campaignId, line.ref, session), session)
            for (const { characterId, amount: asked } of wanted.filter((row) => row.id === line.id)) {
                const sheet = receivers.get(characterId)
                if (!sheet) throw absent()
                const amount = line.type === "narrative" ? { count: 1, coins: null } : asked
                let rowId: string | null = null
                if (amount.coins) addSheetCoins(sheet, amount.coins)
                else if (fields) rowId = addItem(sheet, kept.holdings.find((row) => row.characterId === characterId)?.rowId ?? null, fields, amount.count)
                const to = { characterId, name: sheetName(sheet) }
                kept.holdings = give(kept.holdings, { ...to, rowId }, amount)
                changes.push({ lineId: line.id, name: line.name, type: line.type, from: null, to, ...amount })
            }
        }
        return { viewer, session, doc, sheets, move: { kind: "deliver", changes, recordOnly: false } }
    })

async function loadReward(campaignId: string, blockId: string, revision: number, session: ClientSession): Promise<RewardDoc> {
    const doc = await rewards().findOne({ _id: blockId, campaignId }, { session })
    if (!doc) throw blockMissing()
    if (doc.revision !== revision) throw conflict()
    return doc
}

/** Leva uma quantia de uma pessoa para outra (ou de volta ao baú, com `to` nulo), na ficha e na posse. Quem chama diz se `to` pode receber. */
function carry(line: RewardLine, lineId: string, amount: Amount, from: { characterId: string; name: string }, to: { characterId: string; name: string } | null, sheets: ReadonlyMap<string, Sheet>, recordOnly: boolean): RewardChange {
    const left = take(line.holdings, from.characterId, amount)
    if (!left) throw taken(line.name, line.holdings)
    const had = line.holdings.find((row) => row.characterId === from.characterId)!
    line.holdings = left
    let rowId: string | null = null
    if (!recordOnly && line.type !== "narrative") {
        const giver = sheets.get(from.characterId)
        const out = giver && takeFromSheet(giver, had.rowId, amount)
        if (!out) throw spent(from.name, line.name)
        const receiver = to && sheets.get(to.characterId)
        if (to && !receiver) throw retired(to.name, line.name)
        if (receiver && amount.coins) addSheetCoins(receiver, amount.coins)
        else if (receiver) rowId = addItem(receiver, line.holdings.find((row) => row.characterId === to!.characterId)?.rowId ?? null, out.fields, amount.count)
    }
    if (to) line.holdings = give(line.holdings, { ...to, rowId }, amount)
    return { lineId, name: line.name, type: line.type, from, to, ...amount }
}

export const transfer = (master: Master, blockId: string, revision: number, operation: string, input: TransferInput) =>
    run(master, operation, async (viewer, session) => {
        const doc = await loadReward(viewer.campaignId, blockId, revision, session)
        const line = doc.lines[input.lineId]
        if (!line) throw blockMissing()
        const amount: Amount = input.lineId === COINS_LINE ? { count: 0, coins: input.coins } : { count: input.count ?? 0, coins: null }
        if (isEmpty(amount)) throw new DomainError(400, "Diga quanto vai mudar de mãos.", "REWARD_EMPTY")
        const sheets = await loadSheets(viewer.campaignId, [input.from, input.to], session)
        const receiver = (await receiversOf(viewer.campaignId, sheets, session)).get(input.to)
        if (!receiver) throw absent()
        const held = line.holdings.find((row) => row.characterId === input.from)
        if (!held) throw taken(line.name, line.holdings)
        const change = carry(line, input.lineId, amount, { characterId: held.characterId, name: held.name }, { characterId: input.to, name: sheetName(receiver) }, sheets, input.recordOnly)
        return { viewer, session, doc, sheets, move: { kind: "transfer", changes: [change], recordOnly: input.recordOnly } }
    })

export const undo = (master: Master, blockId: string, moveId: string, revision: number, operation: string, recordOnly: boolean) =>
    run(master, operation, async (viewer, session) => {
        const doc = await loadReward(viewer.campaignId, blockId, revision, session)
        const move = await rewardMoves().findOne({ _id: moveId, campaignId: viewer.campaignId, blockId }, { session })
        if (!move || move.kind === "undo") throw new DomainError(404, "Esta entrega não está mais no histórico.", "NOT_FOUND")
        if (move.undoneBy) throw new DomainError(409, "Isto já foi desfeito.", "REWARD_UNDONE")
        const ids = move.changes.flatMap((change) => [change.from?.characterId ?? [], change.to?.characterId ?? []].flat())
        // Desfazer não é uma entrega nova: o prêmio volta para a ficha de antes, mesmo que a pessoa já tenha saído da campanha.
        const sheets = await loadSheets(viewer.campaignId, ids, session)
        const changes = move.changes.map((change) => {
            const line = doc.lines[change.lineId]!
            const back = { count: change.count, coins: change.coins }
            // Já mudou de mãos: desfaz-se a última passagem primeiro.
            if (!take(line.holdings, change.to!.characterId, back)) throw new DomainError(409, `${change.to!.name} não está mais com “${line.name}”. Desfaça primeiro o que veio depois.`, "REWARD_MOVED")
            // Quem só teve o registro corrigido não recebeu nada na ficha.
            return carry(line, change.lineId, back, change.to!, change.from, sheets, recordOnly || move.recordOnly)
        })
        return { viewer, session, doc, sheets, move: { kind: "undo", changes, recordOnly: recordOnly || move.recordOnly, undoes: moveId } }
    })

/** Para quem o mestre pretende dar. É só um lembrete: a entrega confirma as pessoas. */
export async function planRecipients(master: Master, blockId: string, revision: number, sessionId: string, characterIds: string[]) {
    const viewer = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        const block = await plannedBlock(campaignId, sessionId, blockId, session)
        const doc = (await rewards().findOne({ _id: blockId, campaignId }, { session })) ?? fresh(campaignId, sessionId, blockId)
        if (doc.revision !== revision) throw conflict()
        const known = await receiversOf(campaignId, await loadSheets(campaignId, characterIds, session), session)
        await store({ ...doc, sessionId, sceneId: block.sceneId, title: block.content.title, recipients: characterIds.filter((id) => known.has(id)) }, session)
        return viewer
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? conflict() : error
    })
    await auditReward(master.userId, blockId, { campaignId: viewer.campaignId, action: "destinatarios", characters: characterIds.length })
    await notifyRewards(viewer.campaignId, viewer.ownerId)
}

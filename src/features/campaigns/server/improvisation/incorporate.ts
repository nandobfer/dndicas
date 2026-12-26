import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { PLAY_LIMITS } from "../../play/constants"
import { creationOrder, inScene, isCited, lostInWorld, movedEntries, notesFor, recordBody, timeNotes, withEntries } from "../../improvisation/rules"
import { incorporateSchema, type ImprovisationContent, type ImprovisationDestination, type IncorporateInput } from "../../improvisation/schema"
import { freshness, STALE_TEXT, type SceneEstimate } from "../../improvisation/time"
import type { ImprovisationResult } from "../../improvisation/types"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { improvisations, type ImprovisationDoc } from "../../models/improvisations"
import { plays, type PlayDoc } from "../../models/plays"
import type { PrepContent, PrepContentOf } from "../../session-prep/schema"
import { emptyBlock, type PrepBlock } from "../../session-prep/types"
import { loadIdentities } from "../analysis/records"
import { requestDistribution } from "../cast/distribution/request"
import { auditEncounter, notifyEncounters } from "../encounters/realtime"
import { editEncounterIn } from "../encounters/commands"
import { readEncounterScript } from "../encounters/load"
import { createEntryIn, entryCreated, ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { notifyPlan } from "../plan/realtime"
import { adoptedScript, compareScript, remember } from "../plays/commands"
import { auditPlay, notifyPlay } from "../plays/realtime"
import { measurePreparation } from "../preparation-telemetry"
import { blockMissing, isPlayed, playedScene, prepConflict } from "../session-prep/access"
import { storePrepBlocks } from "../session-prep/blocks"
import { announce } from "../session-prep/commands"
import { addSceneIn, openScript, placedBlock, rewritten, type Editing } from "../session-prep/edit"
import { countTimeProposal, firstOutcome } from "../telemetry"
import { improvisationConflict, improvisationEnded, improvisationSettled, loadImprovisation, situationOf } from "./drafts"
import { fitsRecord, matchesOf } from "./queries"
import { auditImprovisation, notifyImprovisations } from "./realtime"

/**
 * Leva um improviso para o diário e para o roteiro (DND-144), pelos mesmos serviços das telas e numa transação só: ou tudo entra, ou nada
 * muda. O que nasce é "Só mestre"; nada é revelado, nenhum combate começa e nada é marcado como acontecido. Repetir devolve o mesmo resultado.
 */

const chooseFirst = (title: string) => new DomainError(409, `Já existe mais de um registro parecido com “${title}”. Escolha qual usar ou peça um novo.`, "IMPROVISATION_CHOICE")

type Entries = ImprovisationResult["entries"]
/** Cria o que falta e liga ao que já existe. */
async function placeRecords(viewer: JournalViewer, session: ClientSession, doc: ImprovisationDoc, choices: Readonly<Record<string, string>>): Promise<Entries> {
    const { records } = doc.content
    if (!records.length) return []
    const known = await loadIdentities(viewer.campaignId, session)
    const matches = new Map(matchesOf(records, known).map((row) => [row.recordId, row]))
    const targets = new Map<string, string>()
    for (const record of records) {
        const choice = choices[record.id]
        const { suggested, options } = matches.get(record.id)!
        if (choice === "new") continue
        if (choice) {
            const entry = known.find((row) => row.entry?.id === choice)
            if (!entry || !fitsRecord(record, entry)) throw new DomainError(400, `O registro escolhido para “${record.title}” não existe mais ou é de outro tipo.`, "INVALID_REFERENCE")
            targets.set(record.id, choice)
        } else if (suggested) targets.set(record.id, suggested)
        else if (options.length > 1) throw chooseFirst(record.title)
    }
    if (new Set(targets.values()).size !== targets.size) throw new DomainError(400, "Dois registros do improviso não podem virar a mesma entrada do diário.", "INVALID_REFERENCE")

    const fresh = creationOrder(records.filter((record) => !targets.has(record.id)))
    const made = new Set<string>()
    const idOf = (id: string) => targets.get(id) ?? id
    for (const record of fresh) {
        const own = record.relations.flatMap(({ entryId, label }) => (fresh.some((other) => other.id === entryId) && !made.has(entryId) ? [] : [{ entryId: idOf(entryId), label }]))
        // A relação mora em quem é criado agora: a de um registro que já existia, ou que fechava um círculo, vem dita por ele.
        const received = records.flatMap((other) => (other.id !== record.id && (targets.has(other.id) || made.has(other.id)) ? other.relations.flatMap((row) => (row.entryId === record.id ? [{ entryId: idOf(other.id), label: `${other.title}: ${row.label}`.slice(0, JOURNAL_LIMITS.relationLabel) }] : [])) : []))
        const relations = [...new Map([...received, ...own].filter((row) => row.entryId !== record.id).map((row) => [row.entryId, row])).values()]
        const input = journalEntryInputSchema.parse({ kind: record.kind, title: record.title, body: recordBody(record), relations })
        await createEntryIn(viewer, session, `improvisation:${doc._id}:${record.id}`, input, record.id)
        made.add(record.id)
    }
    return records.map((record) => ({ recordId: record.id, entryId: idOf(record.id), created: made.has(record.id) }))
}

/** Os trechos no lugar escolhido. Adaptar um trecho só o troca na cena em que ele está; em outra, vira um trecho novo. */
async function placeBlocks(editing: Editing, content: ImprovisationContent, entries: Entries, { sessionId, sceneId, home, own }: { sessionId: string; sceneId: string; home: boolean; /** É a sessão em que o improviso nasceu, mesmo numa cena nova. */ own: boolean }) {
    const swap = movedEntries(entries)
    const scenes = new Set(editing.scenes.map((scene) => scene.id))
    const ready = (value: PrepContent): PrepContent => {
        const next = withEntries(value, swap)
        return next.kind === "clue" ? { ...next, ways: next.ways.map((way) => (way.sceneId && !scenes.has(way.sceneId) ? { ...way, sceneId: null } : way)) } : next
    }
    let blocks: PrepBlock[] = editing.blocks
    const add = async (id: string, value: PrepContent) => {
        blocks = await placedBlock({ ...editing, blocks }, sessionId, { id, sceneId: inScene(value) ? sceneId : null, index: null, content: value })
    }
    for (const block of content.blocks) {
        const value = ready(block.content)
        const { replaces } = block
        const old = replaces && home ? blocks.find((row) => row.id === replaces.id && !row.removed) : undefined
        if (replaces && home && !old) throw blockMissing()
        if (!replaces || !old || (old.sceneId && old.sceneId !== sceneId)) {
            await add(block.id, value)
            continue
        }
        if (old.revision !== replaces.revision) throw prepConflict()
        if (old.sceneId && isPlayed(editing.content, old.sceneId, editing.lived)) throw playedScene()
        const next = await rewritten(editing, old, value)
        blocks = blocks.map((row) => (row === old ? next : row))
    }
    for (const { recordId, entryId, created } of entries) {
        const record = content.records.find((row) => row.id === recordId)!
        if (!created && !recordBody(record)) continue
        if (created && isCited(recordId, content)) continue
        for (const note of notesFor(record, entryId, created)) await add(randomUUID(), note)
    }
    if (content.time) {
        for (const note of timeNotes({ title: content.title, time: content.time })) await add(randomUUID(), note)
        // As estimativas são da sessão em que o plano nasceu: em outra, as cenas dele não existem.
        if (own) for (const scene of content.time.scenes) blocks = await estimated({ ...editing, blocks }, sessionId, scene)
    }
    await storePrepBlocks(editing.viewer.campaignId, editing.blocks, blocks, editing.session)
}

/** A nova duração de uma cena, para o relógio do Escudo seguir o plano. A cena cortada vira opcional: pular ou concluir continua com o mestre. */
async function estimated(editing: Editing, sessionId: string, { sceneId, minutes, required }: SceneEstimate): Promise<PrepBlock[]> {
    const { blocks } = editing
    if (isPlayed(editing.content, sceneId, editing.lived)) throw playedScene()
    const old = blocks.find((row) => row.sceneId === sceneId && !row.removed && row.content.kind === "pace")
    const base = (old?.content ?? emptyBlock("pace")) as PrepContentOf<"pace">
    const next = { ...base, minutes: minutes ?? base.minutes, required }
    if (!old) return placedBlock(editing, sessionId, { id: randomUUID(), sceneId, index: null, content: next })
    const saved = await rewritten(editing, old, next)
    return blocks.map((row) => (row === old ? saved : row))
}

/** O rascunho vencido não entra (DND-176): conferido aqui, com a partida lida na mesma transação que grava. */
async function requireFresh(doc: ImprovisationDoc, session: ClientSession) {
    if (!doc.time || !doc.content.time) return
    const { reasons } = freshness({ basis: doc.time, playId: doc.playId, sceneId: doc.place?.sceneId ?? null, plan: doc.content.time }, await situationOf(doc, session))
    if (reasons[0] === "ended") throw improvisationEnded()
    if (reasons.length) throw new DomainError(409, `Este rascunho envelheceu. ${reasons.map((reason) => STALE_TEXT[reason]).join(" ")}`, "IMPROVISATION_STALE", { reasons })
}
const STALE_CODES = new Set<string | undefined>(["IMPROVISATION_STALE", "IMPROVISATION_ENDED"])

const destinationOf = (doc: ImprovisationDoc, chosen: ImprovisationDestination | undefined): ImprovisationDestination => {
    if (chosen) return chosen
    const { place } = doc
    if (place?.sceneId) return { type: "scene", sessionId: place.sessionId, sceneId: place.sceneId }
    if (doc.content.blocks.length || doc.content.time) throw new DomainError(400, "Escolha a cena em que este improviso entra.", "IMPROVISATION_DESTINATION")
    return { type: "world" }
}

/** `fresh` nulo: o improviso já tinha entrado, e o resultado é o de antes. */
async function incorporate(master: Master, id: string, revision: number, raw: IncorporateInput) {
    const input = incorporateSchema.parse(raw)
    const draft = await loadImprovisation(master.campaignId, id)
    if (draft.status === "incorporated") return { result: draft.result!, fresh: null }
    const { difficulty } = draft.content
    // Lido antes da transação, como na tela do encontro: a leitura confere o elenco com o roteiro.
    const encounter = difficulty && draft.place ? await readEncounterScript(master, draft.place.sessionId, difficulty.blockId, draft.playId) : null

    const { viewer, doc, result, playId, repeated } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        // Já grava no rascunho: de dois pedidos ao mesmo tempo, o segundo recomeça e encontra o resultado do primeiro.
        const doc = await improvisations().findOneAndUpdate({ _id: id, campaignId }, { $set: { updatedAt: Date.now() } }, { session, returnDocument: "after" })
        if (doc?.status === "incorporated") return { viewer, doc, result: doc.result!, playId: null, repeated: true }
        if (!doc) throw improvisationConflict()
        if (doc.status !== "draft") throw improvisationSettled(doc.status)
        if (doc.revision !== revision) throw improvisationConflict()
        const { content } = doc
        await requireFresh(doc, session)
        const destination = destinationOf(doc, input.destination)
        if (destination.type === "world" && (content.time || (!content.records.length && !content.difficulty))) throw new DomainError(400, "Este improviso só tem trechos de roteiro. Escolha uma cena.", "IMPROVISATION_DESTINATION")

        const writes = destination.type !== "world" && (content.blocks.length > 0 || content.records.length > 0 || !!content.time)
        const open = writes ? await plays().findOne({ campaignId, status: "open", sessionId: destination.sessionId }, { session }) : null
        // Antes de escrever: havia mudanças que o mestre ainda não levou para a partida?
        const clean = open ? (await compareScript(open, viewer, session)).same : false

        const entries = await placeRecords(viewer, session, doc, input.choices)
        const lost = destination.type === "world" && lostInWorld(content.records, (id) => entries.some((row) => row.recordId === id && !row.created))
        if (lost) throw new DomainError(400, lost, "IMPROVISATION_LOSES_TEXT")
        let sceneId: string | null = null
        if (writes) {
            const { sessionId } = destination
            const fresh = destination.type === "new-scene"
            let editing = await openScript(viewer, session, sessionId, { keep: content.blocks.some((block) => block.replaces) })
            sceneId = fresh ? randomUUID() : destination.sceneId
            if (fresh) {
                const at = open?.current.sceneId ?? doc.place?.sceneId
                const after = editing.scenes.findIndex((scene) => scene.id === at)
                await addSceneIn(editing, sessionId, editing.plan.revision, { id: sceneId, title: destination.title, index: after < 0 ? null : after + 1 })
                editing = await openScript(viewer, session, sessionId)
            }
            const own = doc.place?.sessionId === sessionId
            await placeBlocks(editing, content, entries, { sessionId, sceneId, home: !fresh && own, own })
        }
        if (content.difficulty) {
            if (!encounter || !doc.place) throw blockMissing()
            const { blockId, revision: seen, keys, out } = content.difficulty
            await editEncounterIn(master, encounter, doc.place.sessionId, blockId, seen, { type: "units", keys, patch: { out } }, session)
        }
        const play = open ? await followPlay(open, clean, viewer, session) : "none"
        const result: ImprovisationResult = { destination, entries, sceneId, play }
        // As outras opções do pedido respondiam ao mesmo momento: saem junto, e só uma entra.
        if (doc.time) await improvisations().updateMany({ campaignId, "time.requestId": doc.time.requestId, _id: { $ne: id }, status: "draft" }, { $set: { status: "discarded", updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        await improvisations().updateOne({ _id: id, campaignId }, { $set: { status: "incorporated", result, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        return { viewer, doc, result, playId: play === "updated" ? open!._id : null, repeated: false }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? prepConflict() : error
    })
    return { result, fresh: repeated ? null : { viewer, doc, playId, difficulty } }
}

export async function incorporateImprovisation(master: Master, id: string, revision: number, raw: IncorporateInput): Promise<ImprovisationResult> {
    const { result, fresh } = await measurePreparation("improvise.incorporate", () => incorporate(master, id, revision, raw), { skip: ({ fresh }) => !fresh }).catch(async (error: unknown) => {
        // Uma vez por revisão: insistir no mesmo rascunho vencido não infla a conta.
        if (error instanceof DomainError && STALE_CODES.has(error.code) && (await firstOutcome("pace-stale", master.campaignId, `${id}:${revision}`, false))) countTimeProposal("stale")
        throw error
    })
    if (!fresh) return result

    const { viewer, doc, playId, difficulty } = fresh
    if (doc.time) countTimeProposal("incorporated")
    const { campaignId, ownerId, userId } = viewer
    const { destination, entries, sceneId, play } = result
    const created = entries.filter((row) => row.created)
    await auditImprovisation(userId, id, { action: "incorporar", kind: doc.kind, destination: destination.type, created: created.length, linked: entries.length - created.length, blocks: doc.content.blocks.length, play })
    for (const { entryId } of created) await entryCreated(viewer, entryId)
    if (sceneId && destination.type !== "world") {
        await announce(master, destination.sessionId, "incorporar-improviso", { blocks: doc.content.blocks.length })
        if (destination.type === "new-scene") await notifyPlan(campaignId, ownerId)
        await requestDistribution(campaignId, ownerId, destination.sessionId)
    }
    if (difficulty) {
        await auditEncounter(userId, difficulty.blockId, { action: "editar", campo: "units" })
        await notifyEncounters(campaignId, ownerId)
    }
    if (playId) {
        await auditPlay(userId, playId, { action: "usar-roteiro-atual" })
        await notifyPlay(campaignId, ownerId)
    }
    await notifyImprovisations(campaignId, ownerId)
    return result
}

/** A partida passa a usar o roteiro novo quando o improviso é a única diferença; senão, quem decide é o mestre, pelo aviso do Escudo. */
async function followPlay(play: PlayDoc, clean: boolean, viewer: JournalViewer, session: ClientSession): Promise<ImprovisationResult["play"]> {
    if (!clean) return "pending"
    if (play.versions.length >= PLAY_LIMITS.versions) return "limit"
    const $set = await adoptedScript(play, viewer, session)
    if (!$set) return "none"
    await plays().updateOne({ _id: play._id, campaignId: viewer.campaignId }, { ...remember(randomUUID()), $set }, { session })
    return "updated"
}

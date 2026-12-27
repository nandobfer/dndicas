import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { issueId, openIssues, type TableSheet } from "../../cast/issues"
import { fitSlots, isIntact, matchSeed, sameSeed, seedsOf } from "../../cast/match"
import type { CastLifeInput, CastPlaceInput, CastPrepareInput, CastUpdateInput } from "../../cast/schema"
import { CAST_LIMITS, type PrepareImages } from "../../cast/constants"
import type { CastSlot } from "../../cast/types"
import { CampaignModel, MemberModel } from "../../models"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { Combats } from "../../models/combats"
import { Assets } from "../../models/media"
import { Npcs } from "../../models/preparation"
import { Tokens } from "../../models/tokens"
import { newToken } from "../../tokens/schema"
import { lifeOf, recordHp } from "../combat-facts"
import { cleanup } from "../covers"
import { reservedTokens } from "../encounters/reserved"
import { floorAt } from "../floors/access"
import { entryCreated, ownerTransaction } from "../journal/entries"
import type { EntryChange } from "../journal/publication"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { retireNpc } from "../npc-create"
import { notifySheet } from "../preparation"
import { countItems, countRequest, countResume, countSuggestions, measurePreparation, measuring, runsCancelled } from "../preparation-telemetry"
import { sceneOnTable } from "../scene-table"
import { storePrepBlocks } from "../session-prep/blocks"
import { editScript } from "../session-prep/edit"
import { notifyPreps } from "../session-prep/realtime"
import { bindRecord } from "../session-prep/records"
import { linkRecord, recordsChanged } from "../world/links"
import { requestDistribution } from "./distribution/request"
import { fixesOf, type FixPlan } from "./fix"
import { auditCast, notifyCast } from "./realtime"
import { castRecords, castStock, catalogPortrait, countOf, foreignSheet, isBound, needsRecord, ownSheets, recognize, reusesSheet, seedOf, settleMember, syncCast, unwritten } from "./sync"
import { wakeCast } from "./wake"

/** Decisões do mestre sobre o elenco (DND-135). Cada uma leva a revisão que ele viu. */

const conflict = () => new DomainError(409, "O elenco mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
const rewritten = () => new DomainError(409, "O roteiro mudou em outra janela. Confira quem é quem no elenco e prepare de novo.", "REVISION_CONFLICT")
const missing = () => new DomainError(404, "Este participante não está mais no roteiro.", "NOT_FOUND")
const working = () => new DomainError(409, "Este participante está sendo preparado. Espere terminar ou pare antes de mudar.", "CAST_RUNNING")
const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")

async function announce(master: Master, sessionId: string, action: string, details: Record<string, unknown> = {}) {
    await auditCast(master.userId, sessionId, { campaignId: master.campaignId, action, ...details })
    await notifyCast(master.campaignId, master.userId)
}
async function memberOf(master: Master, sessionId: string, id: string, revision: number, session?: ClientSession): Promise<CastMemberDoc> {
    const doc = await castMembers().findOne({ _id: id, campaignId: master.campaignId, sessionId }, { session })
    if (!doc) throw missing()
    if (doc.busy) throw working()
    if (doc.revision !== revision) throw conflict()
    return doc
}
async function store(doc: CastMemberDoc, session?: ClientSession) {
    const { _id, revision, ...set } = { ...doc, updatedAt: Date.now() }
    const saved = await castMembers().updateOne({ _id, revision, busy: false }, { $set: set, $inc: { revision: 1 } }, { session })
    if (!saved.matchedCount) throw conflict()
}

/* ------------------------------------------------------------------ preparar */

export const imageWanted = (doc: CastMemberDoc, images: PrepareImages): boolean => {
    if (images === "none" || doc.sheet.choice?.kind === "linked" || doc.image.kind === "current") return false
    if (doc.image.kind === "none") return images === "generate" && !doc.image.chosen
    return doc.image.kind !== "generate" || images === "generate"
}
/** Fichas que ainda não receberam o retrato desta tentativa. */
const unpictured = (doc: CastMemberDoc) => doc.slots.some((slot) => slot.state === "pending" || (slot.state === "ready" && slot.pictured?.attempt !== doc.image.attempt))
/** O que falta fazer por este participante, sem mudar nada. `fixable`: o que `fixesOf` diz dele. */
export function planOf(doc: CastMemberDoc, images: PrepareImages, fixable?: FixPlan) {
    if (doc.busy || !doc.listed || !doc.sheet.choice) return null
    const linked = doc.sheet.choice.kind === "linked"
    const sheets = linked ? 0 : doc.slots.filter((slot) => slot.state === "pending").length
    const rewriting = doc.sheet.state === "failed" && doc.sheet.task === "rewrite"
    const image = imageWanted(doc, images) && (unpictured(doc) || doc.image.state === "failed")
    const record = (needsRecord(doc) && !isBound(doc)) || (Boolean(doc.owes) && countOf(doc) === 1)
    const fix = !sheets && !rewriting && doc.written ? fixable : undefined
    if (!sheets && !rewriting && !image && !record && !fix) return null
    return { sheets, rewriting, image, record, fix, writes: (sheets > 0 || rewriting) && doc.sheet.choice.kind !== "catalog" && (!doc.written || rewriting) }
}

function queued(before: CastMemberDoc, plan: NonNullable<ReturnType<typeof planOf>>): CastMemberDoc {
    const doc = structuredClone(before)
    if (plan.sheets || plan.rewriting) doc.sheet = { ...doc.sheet, state: "queued", failure: null, task: plan.rewriting ? "rewrite" : "create" }
    // Quem pôs na fila viu a estimativa, que já conta uma correção por ficha.
    if (plan.writes || plan.fix) doc.fix = { allowed: true }
    if (plan.fix) {
        doc.sheet = { ...doc.sheet, state: "queued", failure: null, task: "fix" }
        doc.round++
    }
    if (plan.image) {
        if (doc.image.kind === "none") doc.image.kind = "generate"
        // Pode ter sido cobrada: outra geração só porque o mestre pediu de novo.
        if (doc.image.failure && ["unknown", "provider", "oversize", "storage", "rejected", "limit"].includes(doc.image.failure)) doc.image.attempt++
        doc.image = { ...doc.image, state: "queued", failure: null }
    }
    const busy = plan.sheets > 0 || plan.rewriting || plan.image || !!plan.fix
    return { ...doc, busy, attempts: 0, next: Date.now() }
}

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    const { available } = await structurerAvailability(settings)
    if (!available) throw new DomainError(409, "O agente que escreve as fichas não está disponível agora. Use uma criatura do catálogo ou avise o administrador.", "AI_UNAVAILABLE")
}

/** Outra sessão já está fazendo a ficha desta mesma pessoa. O grupo que só cita o registro não conta. */
async function madeElsewhere(doc: CastMemberDoc, session: ClientSession): Promise<boolean> {
    if (!doc.entryId || countOf(doc) !== 1) return false
    const rows = await castMembers().find({ campaignId: doc.campaignId, _id: { $ne: doc._id }, entryId: doc.entryId, busy: true, "sheet.state": { $in: ["queued", "running"] } }, { session }).toArray()
    return rows.some((row) => countOf(row) === 1)
}

/** Põe na fila quem está decidido. Quem ainda precisa de escolha fica de fora sem travar os outros. */
export async function prepareCast(master: Master, sessionId: string, { items, images, fix }: CastPrepareInput) {
    const seen = new Map(items.map((item) => [item.id, item.revision]))
    const docs = await castMembers().find({ campaignId: master.campaignId, sessionId, _id: { $in: [...seen.keys()] } }).toArray()
    if (docs.some((doc) => !doc.busy && doc.revision !== seen.get(doc._id))) throw conflict()
    const fixes = await fixesOf(docs, { again: fix })
    const wanted = docs.flatMap((doc) => {
        const plan = planOf(doc, images, fixes.get(doc._id))
        return plan ? [{ doc, plan }] : []
    })
    if (!wanted.length) throw new DomainError(400, "Não há nada a preparar aqui. Confira quem ainda precisa de escolha.", "NOTHING_TO_DO")
    if (wanted.some(({ plan }) => plan.writes || plan.fix?.paid)) await requireAgent()
    const stock = await castStock(master.campaignId)
    const created: string[] = []
    const linked: EntryChange[] = []
    let sheets = 0,
        started = 0,
        resumed = 0,
        reused = 0
    let viewer: JournalViewer | undefined
    // O registro novo, o roteiro e a fila mudam juntos: uma falha não deixa ninguém pela metade.
    await editScript(master, sessionId, async (editing) => {
        created.length = linked.length = sheets = started = resumed = reused = 0
        viewer = editing.viewer
        // Duas sessões que citam a mesma pessoa passam por aqui uma de cada vez, e a segunda já encontra o que a primeira criou.
        await CampaignModel.updateOne({ _id: master.campaignId }, { $inc: { revision: 1 } }, { session: editing.session, timestamps: false })
        let world = { ...stock, records: await castRecords(master.campaignId, editing.session) }
        let blocks = editing.blocks
        // O mestre escolheu olhando o roteiro de antes: se um lugar já é de outra pessoa, a edição do roteiro vence.
        const seeds = new Map(seedsOf(blocks).map((seed) => [seed.key, seed]))
        if (wanted.some(({ doc }) => !sameSeed(doc, seeds.get(doc.key)))) throw rewritten()
        let stored = 0
        for (const { doc: seen } of wanted) {
            // A ficha da linha, criada aqui ou escolhida, passou a ser de outra pessoa: trocar por outra é uma nova confirmação.
            if (foreignSheet(seen, world.records)) throw conflict()
            const person = recognize(seen, world)
            if (!person) continue
            const doc = settleMember(person, world)
            const plan = planOf(doc, images, fixes.get(doc._id))
            if ((plan?.sheets || doc.owes) && (await madeElsewhere(doc, editing.session))) continue
            stored++
            if (reusesSheet(seen, doc)) reused++
            if (!plan) {
                await store(doc, editing.session)
                continue
            }
            sheets += plan.sheets
            const next = queued(doc, plan)
            if (plan.record) {
                const subject = doc.sheet.choice?.kind === "linked" ? { kind: "npc" as const, id: doc.sheet.choice.npcId } : ownSheets(doc) ? { kind: "npc" as const, id: doc.slots.find((slot) => slot.npcId)!.npcId! } : null
                const bound = await bindRecord(editing, blocks, doc.places, { entryId: doc.entryId, ref: doc.ref, subject, operation: `cast:${doc._id}:${doc.revision}` })
                if (bound.created) created.push(bound.entryId)
                else if (subject) {
                    const change = await linkRecord(editing.viewer, bound.entryId, subject, null, editing.session)
                    if (change) linked.push(change)
                }
                blocks = bound.blocks
                next.entryId = bound.entryId
                next.owes = false
                if (bound.created) world = { ...world, records: await castRecords(master.campaignId, editing.session) }
            }
            if (next.busy) started++
            // Continua o que já teve desfecho com falha. Quem foi parado volta a "por fazer" e conta como pedido.
            if (next.busy && (doc.sheet.state === "failed" || doc.image.state === "failed")) resumed++
            await store(next, editing.session)
        }
        if (!stored) throw new DomainError(409, "Esta pessoa já está sendo preparada em outra sessão. Quando terminar, ela aparece pronta aqui.", "CAST_RUNNING")
        await storePrepBlocks(master.campaignId, editing.blocks, blocks, editing.session)
    })
    countRequest("cast.run", started - resumed, started > 1 ? "batch" : "one")
    countResume("cast.run", "master", resumed)
    countItems("cast", "reused", reused)
    for (const id of created) await entryCreated(viewer!, id)
    if (linked.length) await recordsChanged({ campaignId: master.campaignId, ownerId: master.userId, userId: master.userId }, { changes: linked, action: "vincular" })
    if (created.length || linked.length) await notifyPreps(master.campaignId, master.userId)
    await announce(master, sessionId, "preparar", { participants: wanted.length, sheets, records: created.length })
    wakeCast()
}

/** Para onde está. As fichas já criadas ficam; a geração de imagem já enviada termina na biblioteca. */
export async function cancelCast(master: Master, sessionId: string, id: string) {
    const doc = await castMembers().findOne({ _id: id, campaignId: master.campaignId, sessionId })
    if (!doc) throw missing()
    if (!doc.busy) return
    const active = (state: string) => state === "queued" || state === "running"
    const back = (state: CastMemberDoc["sheet"]["state"]) => (active(state) ? "idle" : state)
    const saved = await castMembers().updateOne(
        { _id: id, busy: true },
        // Desfazer um "refazer" parado deixa a ficha como estava.
        { $set: { busy: false, "sheet.state": back(doc.sheet.state), "sheet.task": null, "image.state": back(doc.image.state), updatedAt: Date.now() }, $unset: { claim: 1, until: 1 }, $inc: { revision: 1 } },
    )
    if (saved.matchedCount) runsCancelled("cast.run")
    await announce(master, sessionId, "parar")
}

/* ------------------------------------------------------------------ mudar */

async function placedNpcs(campaignId: string, ids: string[], session: ClientSession): Promise<Set<string>> {
    const rows = await Tokens.find({ campaignId, $or: [{ "live.npcId": { $in: ids } }, { "draft.npcId": { $in: ids } }, { "base.npcId": { $in: ids } }] }).select({ "live.npcId": 1, "draft.npcId": 1, "base.npcId": 1 }).session(session).lean()
    return new Set(rows.flatMap((row) => [row.live, row.draft, row.base].flatMap((token) => (token && "npcId" in token ? [String(token.npcId)] : []))))
}

/** Menos gente do que fichas: sai sozinha só a ficha em que ninguém mexeu e que não está em nenhuma cena. */
async function retireExtras(master: Master, doc: CastMemberDoc, session: ClientSession): Promise<{ slots: CastSlot[]; retired: string[]; files: string[] }> {
    const fitted = fitSlots(doc.slots, countOf(doc), doc.issued)
    let left = fitted.extra
    const retired: string[] = [], files: string[] = []
    if (!left) return { slots: fitted.slots, retired, files }
    const { campaignId } = master
    const placed = await placedNpcs(campaignId, fitted.slots.flatMap((slot) => slot.npcId ?? []), session)
    const slots = [...fitted.slots]
    for (const slot of [...slots].sort((a, b) => b.n - a.n)) {
        if (!left || slot.state !== "ready") continue
        const npc = await Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).session(session)
        if (npc && !isIntact(npc, slot.base, placed.has(slot.npcId!))) continue
        if (npc) {
            const key = retireNpc(npc)
            npc.updatedBy = master.userId
            npc.revision++
            await npc.save({ session })
            await (await import("../combat")).detach(campaignId, `npc:${slot.npcId}`, master.userId, session)
            retired.push(slot.npcId!)
            if (key) files.push(key)
        }
        slots.splice(slots.indexOf(slot), 1)
        left--
    }
    return { slots, retired, files }
}

/** Controle e permissões valem também para as fichas já criadas. */
async function applyControl(master: Master, doc: CastMemberDoc, session: ClientSession) {
    const { memberId, permissions } = doc.control
    const touched: string[] = [], members = new Set<string | null | undefined>([memberId])
    if (doc.sheet.choice?.kind === "linked") return { touched, members }
    for (const slot of doc.slots) {
        const npc = slot.npcId && (await Npcs.findOne({ _id: slot.npcId, campaignId: master.campaignId, active: true }).session(session))
        if (!npc) continue
        members.add(npc.controllerMemberId)
        const intact = npc.revision <= slot.base
        npc.controllerMemberId = memberId
        npc.set("permissions", memberId ? permissions : undefined)
        npc.updatedBy = master.userId
        npc.revision++
        await npc.save({ session })
        if (intact) slot.base = npc.revision
        touched.push(slot.npcId!)
    }
    if (touched.length) {
        const campaign = await CampaignModel.findById(master.campaignId).session(session)
        if (campaign) await (await import("../exploration")).exploreFloors(campaign, session)
    }
    return { touched, members }
}

export async function updateCast(master: Master, sessionId: string, id: string, revision: number, input: CastUpdateInput) {
    const { campaignId, userId } = master
    const stock = await castStock(campaignId)
    const done = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const before = await memberOf(master, sessionId, id, revision, session)
        let doc = structuredClone(before)
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        const settled = () => {
            if (ownSheets(doc)) throw new DomainError(409, "Este participante já tem ficha. Use “Refazer a ficha” ou remova as fichas dele em NPCs.", "SHEET_EXISTS")
        }
        const choose = (choice: CastMemberDoc["sheet"]["choice"]) => {
            if (JSON.stringify(choice) === JSON.stringify(doc.sheet.choice)) return
            if (doc.sheet.choice?.kind === "linked") doc.slots = []
            Object.assign(doc, unwritten(), { owes: false, round: doc.round + 1 })
            doc.sheet = { ...doc.sheet, choice, state: "idle", failure: null, task: null }
        }
        if (input.entry !== undefined) {
            settled()
            const record = input.entry && stock.records.find((row) => row.entryId === input.entry && !row.character)
            if (input.entry && !record) throw wrong("Este registro não existe mais ou não é de um NPC.")
            const match = matchSeed({ ...seedOf(doc), person: false, ref: input.entry ? { type: "entry", id: input.entry } : doc.ref?.type === "catalog" ? doc.ref : null }, record ? [record] : [], stock.creatures)!
            choose(match.choice)
            Object.assign(doc, { chosen: true, other: input.entry === null, entryId: input.entry, doubt: match.doubt })
        }
        if (input.sheet) {
            settled()
            const { sheet } = input
            if (sheet.kind === "linked") {
                if (countOf(doc) > 1) throw wrong("Um grupo precisa de fichas próprias. Escolha uma criatura ou uma ficha nova.")
                const record = stock.records.find((row) => row.npcId === sheet.npcId && !row.character)
                if (!record && !(await Npcs.exists({ _id: sheet.npcId, campaignId, active: true }).session(session))) throw wrong("Esta ficha não está mais na mesa.")
                doc.entryId = record?.entryId ?? null
            } else if (sheet.kind !== "ai" && !stock.creatures.some((row) => row.id === sheet.id)) throw wrong("Esta criatura não está mais no catálogo.")
            choose(sheet)
            // Escolher a ficha com homônimos à vista é dizer que não é nenhum deles.
            Object.assign(doc, { chosen: true, other: sheet.kind !== "linked" && (doc.other || Boolean(doc.doubt?.entries.length)), doubt: null })
        }
        if (input.count !== undefined) {
            if (doc.sheet.choice?.kind === "linked" && (input.count ?? doc.scripted) > 1) throw wrong("Esta pessoa já tem uma ficha só dela. Escolha outra origem para formar um grupo.")
            doc.count = input.count === doc.scripted ? null : input.count
        }
        if (input.keep !== undefined) doc.keep = input.keep
        if (input.hp) doc.hp = input.hp
        if (input.guidance !== undefined) {
            // A ficha ainda não foi escrita, ou só falhou: o próximo pedido já leva a orientação nova.
            if (input.guidance !== doc.sheet.guidance && !ownSheets(doc)) Object.assign(doc, { written: null, round: doc.round + 1 })
            doc.sheet.guidance = input.guidance
        }
        if (input.image) {
            const { kind, assetId, prompt } = input.image
            if (assetId && !(await Assets.exists({ _id: assetId, campaignId, status: "ready", mime: { $in: ["image/png", "image/jpeg", "image/webp"] } }).session(session))) throw wrong("Esta imagem não está mais na biblioteca da campanha.")
            if (kind === "catalog" && !(doc.sheet.choice && "id" in doc.sheet.choice)) throw wrong("Só uma criatura do catálogo tem imagem do catálogo.")
            if (kind === "catalog" && !catalogPortrait(doc, stock)) throw wrong("Esta criatura não tem imagem no catálogo. Gere uma ou escolha da biblioteca.")
            const same = doc.image.kind === kind && doc.image.assetId === assetId && doc.image.prompt === prompt
            doc.image = same ? { ...doc.image, chosen: true } : { kind, assetId, prompt, chosen: true, attempt: doc.image.attempt + 1, state: "idle", failure: null }
        }
        if (input.token) doc.token = input.token
        let control: Awaited<ReturnType<typeof applyControl>> | null = null
        if (input.control) {
            const { memberId } = input.control
            if (memberId && !(await MemberModel.exists({ _id: memberId, campaignId, status: "joined", role: "player" }).session(session))) throw wrong("Este jogador não está mais na campanha.")
            doc.control = input.control
            control = await applyControl(master, doc, session)
        }
        const extras = doc.sheet.choice?.kind === "linked" ? { slots: doc.slots, retired: [], files: [] } : await retireExtras(master, doc, session)
        doc.slots = extras.slots
        doc = settleMember(doc, stock)
        await store(doc, session)
        return { control, reused: reusesSheet(before, doc), ...extras }
    })
    if (done.reused) countItems("cast", "reused", 1)
    for (const key of done.files) await cleanup(key)
    for (const npcId of done.retired) await recordAudit({ userId, entidade: "NpcCampanha", entidadeId: npcId, acao: "ATUALIZAR", depois: { campaignId, operation: "elenco retirar", active: false } })
    if (done.control?.touched.length || done.retired.length) {
        ;(await import("@/features/hocuspocus/server/lifecycle")).invalidateRooms(campaignId, undefined, "administration")
        const { notifyLink } = await import("../token-realtime")
        for (const npcId of done.control?.touched ?? []) await notifyLink(campaignId, "npcs", npcId).catch(() => undefined)
        await notifySheet(campaignId, userId, done.control?.touched.length ? "control" : "npcs", [...(done.control?.members ?? [])])
    }
    await announce(master, sessionId, "ajustar", { fields: Object.keys(input), retired: done.retired.length, controlled: done.control?.touched.length ?? 0 })
    await requestDistribution(campaignId, userId, sessionId)
}

/** Refazer: outra versão da ficha, que só troca o que continua como foi escrito. */
export async function rewriteCast(master: Master, sessionId: string, id: string, revision: number, input: { guidance: string; sheet?: { kind: "catalog" | "variant"; id: string } | { kind: "ai" } }) {
    const doc = structuredClone(await memberOf(master, sessionId, id, revision))
    if (!ownSheets(doc)) throw new DomainError(409, "Este participante ainda não tem uma ficha escrita aqui.", "NO_SHEET")
    const choice = input.sheet ?? doc.sheet.choice
    if (choice?.kind !== "catalog") await requireAgent()
    doc.sheet = { ...doc.sheet, choice, guidance: input.guidance, state: "queued", failure: null, task: "rewrite" }
    // Refazer confirma um pedido só. Se a ficha nova vier com dois PV, a correção paga espera a estimativa de "Preparar" ou de "Corrigir".
    await ownerTransaction(master.campaignId, master.userId, (_viewer, session) => store({ ...doc, chosen: true, fix: { allowed: false }, round: doc.round + 1, busy: true, attempts: 0, next: Date.now() }, session))
    countRequest("cast.run", 1)
    await announce(master, sessionId, "refazer")
    wakeCast()
}

/** Outra ficha no lugar de uma que o mestre tinha removido. */
export async function renewSlot(master: Master, sessionId: string, id: string, revision: number, n: number) {
    await ownerTransaction(master.campaignId, master.userId, async (_viewer, session) => {
        const doc = structuredClone(await memberOf(master, sessionId, id, revision, session))
        const slot = doc.slots.find((row) => row.n === n && row.state === "gone")
        if (!slot) throw missing()
        Object.assign(slot, { state: "pending", attempt: slot.attempt + 1, pictured: null, base: 0 })
        doc.sheet = { ...doc.sheet, state: "idle", failure: null, task: null }
        await store(doc, session)
    })
    await announce(master, sessionId, "recriar")
}

/** O que ficou como sugestão porque o mestre tinha mudado: aplicar em todas as fichas dele ou dispensar. */
export async function settleSuggestion(master: Master, sessionId: string, id: string, revision: number, accept: boolean) {
    const { campaignId, userId } = master
    const settle = () => ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const doc = structuredClone(await memberOf(master, sessionId, id, revision, session))
        const members: (string | null | undefined)[] = []
        if (accept && doc.suggestion) {
            await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
            for (const slot of doc.slots) {
                const npc = slot.npcId && (await Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).session(session))
                if (!npc) continue
                npc.statBlock = { ...npc.statBlock, ...doc.suggestion }
                npc.markModified("statBlock")
                npc.updatedBy = userId
                npc.revision++
                await npc.save({ session })
                members.push(npc.permissions?.read ? npc.controllerMemberId : null)
            }
        }
        await store({ ...doc, suggestion: null }, session)
        return { members, decided: Boolean(doc.suggestion) }
    })
    const { members, decided } = await (accept ? measurePreparation("cast.approve", settle) : settle())
    if (decided) countSuggestions("cast", accept ? "accepted" : "discarded")
    if (accept) {
        ;(await import("../combat-refresh")).refreshCombat(campaignId)
        await notifySheet(campaignId, userId, "npcs", members)
    }
    await announce(master, sessionId, accept ? "aceitar-sugestão" : "dispensar-sugestão")
}

const inFight = () => new DomainError(409, "Esta ficha está num combate em andamento. Mude o PV na própria ficha.", "SHEET_IN_COMBAT")
/**
 * A ficha traz dois PV, e o mestre disse qual vale (DND-181). `written` passa o PV das fichas em conflito para o número escrito, com o dano
 * que já tinham; `current` só encerra a dúvida. A fórmula fica como está nos dois casos.
 */
export async function decideLife(master: Master, sessionId: string, id: string, revision: number, { use }: CastLifeInput) {
    const { campaignId, userId } = master
    const done = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const doc = structuredClone(await memberOf(master, sessionId, id, revision, session))
        const npcs = doc.sheet.choice?.kind === "linked" ? [] : await Npcs.find({ campaignId, active: true, _id: { $in: doc.slots.flatMap((slot) => slot.npcId ?? []) } }).session(session)
        const sheetOf = (npc: (typeof npcs)[number]): TableSheet => ({ hpMax: npc.hpMax, formula: String((npc.statBlock as { hitPointsFormula?: unknown }).hitPointsFormula ?? "") })
        const open = openIssues(doc, npcs.map(sheetOf))
        const life = open.find((issue) => issue.kind === "life")
        if (!open.length || (use === "written" && !life?.written)) throw conflict()
        const members: (string | null | undefined)[] = [], changed: { id: string; from: number; to: number }[] = []
        if (use === "written") {
            await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
            const fight = (await Combats.findOne({ campaignId }).session(session).lean())?.fight
            const fighting = new Set(fight?.status === "running" ? fight.slots.map((slot) => slot.key) : [])
            for (const npc of npcs) {
                if (!openIssues(doc, [sheetOf(npc)]).some((issue) => issue.kind === "life")) continue
                const npcId = String(npc._id), slot = doc.slots.find((row) => row.npcId === npcId)!
                if (fighting.has(`npc:${npcId}`)) throw inFight()
                const from = npc.hpMax, before = lifeOf(npc), untouched = npc.revision <= slot.base
                npc.hpMax = life!.written!
                npc.hpCurrent = Math.max(0, npc.hpMax - (from - npc.hpCurrent))
                npc.updatedBy = userId
                npc.revision++
                await npc.save({ session })
                await recordHp(campaignId, { key: `npc:${npcId}`, name: String((npc.statBlock as { name?: unknown }).name ?? "") }, "set", before, lifeOf(npc), session)
                if (untouched) slot.base = npc.revision
                members.push(npc.permissions?.read ? npc.controllerMemberId : null)
                changed.push({ id: npcId, from, to: npc.hpMax })
            }
        }
        await store({ ...doc, resolved: [...new Set([...(doc.resolved ?? []), ...open.map(issueId)])] }, session)
        return { members, changed }
    })
    for (const { id: npcId, from, to } of done.changed) await recordAudit({ userId, entidade: "NpcCampanha", entidadeId: npcId, acao: "ATUALIZAR", antes: { hpMax: from }, depois: { campaignId, operation: "elenco decidir PV", hpMax: to } })
    if (done.changed.length) {
        ;(await import("../combat-refresh")).refreshCombat(campaignId)
        await notifySheet(campaignId, userId, "npcs", done.members)
    }
    await announce(master, sessionId, "decidir-pv", { use })
}

/** O mestre mudou alguma das fichas depois de escritas pela IA? Só para a coleta (DND-147). */
async function touchedSheets({ campaignId, slots }: CastMemberDoc): Promise<boolean> {
    const bases = new Map(slots.flatMap((slot) => (slot.npcId ? [[slot.npcId, slot.base] as const] : [])))
    const rows = await Npcs.find({ campaignId, _id: { $in: [...bases.keys()] } }).select({ revision: 1 }).lean()
    return rows.some((row) => row.revision > bases.get(String(row._id))!)
}
export async function reviewCast(master: Master, sessionId: string, id: string, revision: number) {
    const decision = await measurePreparation("cast.approve", async () => {
        const doc = await memberOf(master, sessionId, id, revision)
        const touched = doc.review && measuring() ? await touchedSheets(doc).catch(() => null) : null
        await ownerTransaction(master.campaignId, master.userId, (_viewer, session) => store({ ...doc, review: false }, session))
        return touched === null ? null : touched ? ("adjusted" as const) : ("accepted" as const)
    })
    if (decision) countSuggestions("cast", decision)
    await announce(master, sessionId, "conferir")
}

/* ------------------------------------------------------------------ levar à cena */

/**
 * Leva as fichas à cena, num passo só de desfazer. Quem já está nela é pulado. Numa cena guardada, os tokens esperam a ativação; na que
 * está na mesa, entram na hora, menos quem um encontro reserva, que continua na preparação dele (DND-159).
 */
export async function placeCast(master: Master, sessionId: string, { sceneId, items: confirmed, live }: CastPlaceInput) {
    const { campaignId, userId } = master
    const { members: docs } = await syncCast(master, sessionId)
    const seen = new Map(confirmed.map((item) => [item.id, item.revision]))
    const chosen = docs.filter((doc) => seen.has(doc._id))
    // O roteiro pode ter tirado alguém ou trocado a pessoa da linha: só vai à cena quem o mestre viu ao confirmar.
    if (chosen.length !== seen.size || chosen.some((doc) => doc.revision !== seen.get(doc._id))) throw conflict()
    const slots = chosen.flatMap((doc) => doc.slots.filter((slot) => slot.state === "ready").map((slot) => ({ doc, slot })))
    if (!slots.length) throw new DomainError(400, "Prepare as fichas antes de levar o elenco à cena.", "NOTHING_TO_DO")
    if (slots.length > CAST_LIMITS.place) throw new DomainError(400, `Leve até ${CAST_LIMITS.place} fichas por vez.`, "CAST_LIMIT")
    const [{ Scenes }, { MapVersions, MapAssets }, { tokenSide }, { gridCenter }] = await Promise.all([import("../../models/scenes"), import("../../models/maps"), import("../../cast/token-size"), import("./center")])
    const scene = await Scenes.findOne({ campaignId, _id: sceneId }).lean()
    if (!scene) throw wrong("Esta cena não existe mais.")
    const table = (await CampaignModel.findById(campaignId).select("table").lean())?.table,
        onTable = !!table && !!floorAt({ table }, sceneId)
    // A cena entrou na mesa depois que a janela abriu: o mestre precisa ver quem o grupo verá.
    if (onTable && !live) throw sceneOnTable()
    const npcs = new Map((await Npcs.find({ campaignId, active: true, _id: { $in: slots.map(({ slot }) => slot.npcId) } }).select({ "statBlock.name": 1, "statBlock.size": 1 }).lean()).map((row) => [String(row._id), row.statBlock as { name?: string; size?: string }]))
    const rows = await Tokens.find({ campaignId, sceneId }).select({ live: 1, draft: 1 }).lean()
    const present = new Set(rows.flatMap((row) => { const token = row.draft === undefined ? row.live : row.draft; return token && "npcId" in token ? [String(token.npcId)] : [] }))
    // Duas linhas do roteiro podem ser a mesma pessoa: um token só.
    const wanted = slots.filter(({ slot }, i) => npcs.has(slot.npcId!) && slots.findIndex((row) => row.slot.npcId === slot.npcId) === i)
    const items = wanted
        .filter(({ slot }) => !present.has(slot.npcId!))
        .map(({ doc, slot }) => {
            const npc = npcs.get(slot.npcId!)!
            const total = doc.slots.length
            const name = doc.token.name ? (total > 1 ? `${doc.token.name} ${slot.n}` : doc.token.name) : (npc.name ?? doc.name)
            return { npcId: slot.npcId!, name: name.slice(0, 120), side: doc.token.side ?? tokenSide(npc.size), hidden: doc.token.hidden }
        })
    if (items.length) {
        const position = await gridCenter(campaignId, scene, { MapVersions, MapAssets })
        const reserved = onTable ? await mongoose.connection.transaction((session) => reservedTokens(campaignId, sceneId, session)) : () => true
        const held = items.filter(({ npcId, name }) => reserved(newToken({ kind: "npc", npcId, name }, "", 1, position, 1), false)),
            entering = items.filter((item) => !held.includes(item))
        if (entering.length) {
            const headers = new Headers({ "If-Match": String(table!.version), "X-Scene": sceneId, "X-Operation": randomUUID() })
            await (await import("../table-commands")).commitTable(campaignId, headers, { id: userId }, { kind: "tokens", cmd: { action: "place", position, items: entering } })
        }
        if (held.length) {
            const headers = new Headers({ "If-Match": String(scene.revision), "X-Operation": randomUUID() })
            const { tokenService } = await import("../tokens")
            await tokenService(true, { id: campaignId, sceneId, path: ["commands"] }, { method: "POST", headers, url: "https://local.invalid", json: async () => ({ action: "place", position, items: held }) }, { id: userId })
        }
        await announce(master, sessionId, "levar-à-cena", { sceneId, placed: items.length })
        return { placed: items.length, skipped: wanted.length - items.length, held: onTable ? held.length : 0 }
    }
    return { placed: 0, skipped: wanted.length, held: 0 }
}

import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { CampaignModel } from "../../models"
import { pregenBatches, pregenDrafts, type PregenBatchDoc, type PregenDraftDoc } from "../../models/pregen-drafts"
import { Pregens } from "../../models/pregens"
import { isPending, PREGEN_LIMITS as L, PREGEN_NEEDS, PREGEN_PARTS, type PregenFailure, type PregenPart } from "../../pregens/constants"
import type { PregenRequest } from "../../pregens/schema"
import type { PregenPartState } from "../../pregens/types"
import { missing } from "../access"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, countResume, countSuggestions, runsCancelled } from "../preparation-telemetry"
import { readContext } from "./context"
import { readMarks } from "./marks"
import { auditPregenDrafts, notifyPregenDrafts } from "./realtime"
import { wakePregens } from "./wake"

/** Decisões do mestre sobre os personagens da IA (DND-170). Aprovar fica em `approve.ts`. */

const stale = () => new DomainError(409, "Este personagem mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
const working = () => new DomainError(409, "Este personagem ainda está sendo criado. Espere terminar ou pare antes.", "PREGEN_RUNNING")
const locked = () => new DomainError(409, "Este personagem já está com os jogadores. Tire-o da lista e libere a vaga antes de refazer.", "PREGEN_LOCKED")

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    const { available } = await structurerAvailability(settings)
    if (!available) throw new DomainError(409, "O agente que cria os personagens não está disponível agora. Avise o administrador ou monte a ficha à mão.", "AI_UNAVAILABLE")
}
async function announce(master: Master, id: string, action: string, details: Record<string, unknown> = {}) {
    await auditPregenDrafts(master.userId, id, { campaignId: master.campaignId, action, ...details })
    await notifyPregenDrafts(master.campaignId, master.userId)
}

/** Falhas em que a mesma resposta voltaria igual, ou que já foram cobradas: só outra rodada muda o resultado. */
const SPENT: ReadonlySet<PregenFailure> = new Set(["choices", "changed"])
const again = (failure: PregenFailure | null) => failure === null || !SPENT.has(failure)

/* ------------------------------------------------------------------ lote */

export async function generatePregens(master: Master, input: PregenRequest) {
    const { campaignId, userId: ownerId } = master
    const find = () => pregenBatches().findOne({ campaignId, operation: input.operation })
    if (await find()) return
    await requireAgent()
    const now = Date.now()
    const { operation, count, level, idea, ideas, portraits } = input
    const doc: PregenBatchDoc = {
        _id: randomUUID(), campaignId, ownerId, instance: instance(), operation, count, level, idea, ideas, portraits,
        revision: 1, state: "running", failure: null, round: 1, context: null, busy: true, attempts: 0, next: now, createdAt: now, updatedAt: now,
    }
    const created = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        // Dois pedidos ao mesmo tempo passam por aqui um de cada vez.
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        if (await pregenBatches().findOne({ campaignId, operation }, { session })) return false
        if ((await pregenBatches().countDocuments({ campaignId, busy: true }, { session })) >= L.running)
            throw new DomainError(409, `Já há ${L.running} pedidos em andamento. Espere um deles terminar ou pare antes de pedir outro.`, "PREGEN_LIMIT")
        await pregenBatches().insertOne(doc, { session })
        return true
    })
    if (!created) return
    countRequest("pregen.compose")
    await announce(master, doc._id, "gerar", { count, portraits })
    wakePregens()
}

async function batchOf(master: Master, id: string) {
    const doc = await pregenBatches().findOne({ _id: id, campaignId: master.campaignId })
    if (!doc) throw missing()
    return doc
}
export async function stopBatch(master: Master, id: string) {
    const doc = await batchOf(master, id)
    if (!doc.busy) return
    const saved = await pregenBatches().updateOne({ _id: id, busy: true }, { $set: { busy: false, state: "stopped", updatedAt: Date.now() }, $unset: { claim: 1, until: 1 }, $inc: { revision: 1 } })
    if (!saved.matchedCount) return
    runsCancelled("pregen.compose")
    await announce(master, id, "parar o pedido")
}
export async function retryBatch(master: Master, id: string, revision: number) {
    const doc = await batchOf(master, id)
    if (doc.busy) return
    if (doc.revision !== revision || (doc.state !== "failed" && doc.state !== "stopped")) throw stale()
    await requireAgent()
    const fresh = !again(doc.failure)
    const saved = await pregenBatches().updateOne(
        { _id: id, revision, busy: false },
        { $set: { busy: true, state: "running", failure: null, attempts: 0, next: Date.now(), dismissed: false, updatedAt: Date.now(), ...(fresh ? { round: doc.round + 1, context: null } : {}) }, $inc: { revision: 1 } },
    )
    if (!saved.matchedCount) throw stale()
    countResume("pregen.compose", "master")
    await announce(master, id, "tentar de novo")
    wakePregens()
}
export async function dismissBatch(master: Master, id: string) {
    const doc = await batchOf(master, id)
    if (doc.busy) throw working()
    await pregenBatches().updateOne({ _id: id, busy: false }, { $set: { dismissed: true, updatedAt: Date.now() }, $inc: { revision: 1 } })
    await announce(master, id, "dispensar o pedido")
}

/* ------------------------------------------------------------------ personagem */

async function draftOf(master: Master, id: string, session?: ClientSession) {
    const doc = await pregenDrafts().findOne({ _id: id, campaignId: master.campaignId, status: { $ne: "discarded" } }, { session })
    if (!doc) throw missing()
    return doc
}
/** O personagem fora da lista dos jogadores e sem dono. Nulo: a ficha ainda não existe. */
async function openPregen(doc: PregenDraftDoc, session: ClientSession) {
    if (!doc.pregenId) return null
    const row = await Pregens.findOne({ _id: doc.pregenId, campaignId: doc.campaignId, active: true }).select("available claimedBy").session(session).lean()
    if (!row) throw missing()
    if (row.available || row.claimedBy) throw locked()
    return row
}
/** Se a parte de que ela depende está pronta, entra na fila; senão, espera. */
const place = (parts: PregenDraftDoc["parts"], part: PregenPart): "queued" | "waiting" => {
    const need = PREGEN_NEEDS[part]
    return !need || parts[need].state === "ready" ? "queued" : "waiting"
}

/** `part`: refaz só ela. Sem `part`: continua tudo o que falhou ou foi parado. */
async function restart(master: Master, id: string, revision: number, wanted: { part: PregenPart; guidance: string } | null) {
    const { campaignId, userId } = master
    await requireAgent()
    // Outra rodada lê a preparação como ela está agora; a mesma rodada repete o pedido e aproveita a resposta paga.
    const context = wanted ? await readContext(campaignId) : null
    const resumed = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        const doc = await draftOf(master, id, session)
        if (doc.busy) throw working()
        if (doc.revision !== revision) throw stale()
        await openPregen(doc, session)
        const marks = doc.pregenId ? await readMarks(doc.pregenId, session) : null
        const parts = { ...doc.parts }
        const chosen = wanted ? [wanted.part] : PREGEN_PARTS.filter((part) => parts[part].state === "failed" || parts[part].state === "stopped")
        if (!chosen.length) throw new DomainError(400, "Não há nada a continuar neste personagem.", "NOTHING_TO_DO")
        const broken = chosen.some((part) => parts[part].state === "failed" || parts[part].state === "stopped")
        for (const part of chosen) {
            const old = parts[part]
            // Um retrato que falhou já pode ter sido cobrado; o que só foi parado ainda pode chegar.
            const same = !wanted && (old.state === "stopped" || (part !== "portrait" && again(old.failure)))
            const next: PregenPartState = { ...old, state: place(parts, part), failure: null, problems: undefined, round: same ? old.round : old.round + 1, guidance: wanted ? wanted.guidance : old.guidance, seen: marks?.[part] ?? old.seen }
            if (wanted && next.state === "waiting") throw new DomainError(409, "Esta parte depende de outra que ainda não está pronta.", "PREGEN_ORDER")
            parts[part] = next
        }
        const now = Date.now()
        await pregenDrafts().updateOne({ _id: id, revision }, { $set: { parts, status: "draft", busy: true, attempts: 0, next: now, updatedAt: now, ...(context ? { context } : {}) }, $inc: { revision: 1 } }, { session })
        // Volta à revisão: o que mudou precisa ser aprovado de novo.
        if (doc.pregenId) await Pregens.updateOne({ _id: doc.pregenId }, { $set: { review: true } }, { session, timestamps: false })
        return broken
    })
    if (resumed) countResume("pregen.generate", "master")
    else countRequest("pregen.generate")
    await announce(master, id, wanted ? `refazer: ${wanted.part}` : "continuar")
    wakePregens()
}
export const redoPart = (master: Master, id: string, revision: number, wanted: { part: PregenPart; guidance: string }) => restart(master, id, revision, wanted)
export const resumeDraft = (master: Master, id: string, revision: number) => restart(master, id, revision, null)

/** Para onde está. O que já ficou pronto continua; um retrato já enviado termina na biblioteca. */
export async function stopDraft(master: Master, id: string) {
    const doc = await draftOf(master, id)
    if (!doc.busy) return
    const parts = Object.fromEntries(PREGEN_PARTS.map((part) => [part, isPending(doc.parts[part].state) ? { ...doc.parts[part], state: "stopped" } : doc.parts[part]])) as PregenDraftDoc["parts"]
    // A parte que terminou neste instante muda o documento: a posse é conferida pelo horário da última gravação.
    const saved = await pregenDrafts().updateOne({ _id: id, busy: true, updatedAt: doc.updatedAt }, { $set: { parts, busy: false, updatedAt: Date.now() }, $unset: { claim: 1, until: 1 }, $inc: { revision: 1 } })
    if (!saved.matchedCount) return stopDraft(master, id)
    runsCancelled("pregen.generate")
    await announce(master, id, "parar")
}

export async function discardDraft(master: Master, id: string, revision: number) {
    const { campaignId, userId } = master
    const doc = await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        const doc = await draftOf(master, id, session)
        if (doc.busy) throw working()
        if (doc.revision !== revision || doc.status !== "draft") throw stale()
        if (await openPregen(doc, session)) await Pregens.updateOne({ _id: doc.pregenId }, { $set: { active: false, updatedBy: userId }, $unset: { portraitAsset: 1 }, $inc: { revision: 1 } }, { session })
        await pregenDrafts().updateOne({ _id: id, revision }, { $set: { status: "discarded", updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        return doc
    })
    if (doc.pregenId) countSuggestions("pregens", "discarded")
    await announce(master, id, "descartar")
}

import { isDeepStrictEqual } from "node:util"
import type { ClientSession } from "mongoose"
import { recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc, type CampaignPlanVersionDoc } from "../../models/plan"
import { PLAN_LIMITS, type PlanKind, type PlanVersionKind } from "../../plan/constants"
import type { PlanVersionInput } from "../../plan/schema"
import type { PlanContent, PlanVersionDetailDto, PlanVersionDto, StoredPlanContent } from "../../plan/types"
import { requestDistribution } from "../cast/distribution/request"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { measurePreparation } from "../preparation-telemetry"
import { readFacts } from "./facts"
import { contentOf, planConflict, readPlan, storePlan } from "./plan"
import { notifyPlan } from "./realtime"
import { readReferences } from "./references"

/** Versões do plano (DND-126): o original, que nunca muda, as que o mestre salvou com nome e as cópias automáticas. */

const gone = () => new DomainError(404, "Versão não encontrada.", "NOT_FOUND")

/** Guarda uma cópia do conteúdo e devolve o número dela; `lastVersion` do plano é atualizado por quem chama. */
export async function snapshot(viewer: Pick<JournalViewer, "campaignId" | "userId">, version: number, kind: PlanVersionKind, content: PlanContent, session: ClientSession, name = ""): Promise<number> {
    const { campaignId } = viewer
    const counts: Partial<Record<PlanKind, number>> = {}
    for (const node of content.nodes) counts[node.kind] = (counts[node.kind] ?? 0) + 1
    // A cópia é sempre do plano de agora, então as uniões dele são as dela. Plano que ainda não tem o campo nunca uniu
    // sessões com roteiro: grava nenhuma, que é diferente de não saber.
    const joins = (await CampaignPlans.findOne({ campaignId }).select({ joins: 1 }).session(session).lean<Pick<CampaignPlanDoc, "joins">>())?.joins ?? {}
    await CampaignPlanVersions.create([{ campaignId, version, kind, name, content, joins, counts, createdBy: viewer.userId, createdAt: new Date() }], { session })
    if (kind === "auto" || kind === "restore") {
        const old = await CampaignPlanVersions.find({ campaignId, kind: { $in: ["auto", "restore"] } }).sort({ version: -1 }).skip(PLAN_LIMITS.autoVersions).select({ _id: 1 }).session(session).lean()
        if (old.length) await CampaignPlanVersions.deleteMany({ _id: { $in: old.map((row) => row._id) } }, { session })
    }
    return version
}

/**
 * O plano como está agora, para a partida que começa a usá-lo (DND-133). Se uma versão que nunca é apagada já diz o mesmo, vale o
 * número dela. Não muda a revisão do plano: nada do que o mestre está editando vira conflito.
 */
export async function keepPlayed(viewer: Pick<JournalViewer, "campaignId" | "userId">, session: ClientSession): Promise<number | null> {
    const { campaignId } = viewer
    const doc = await CampaignPlans.findOne({ campaignId }).session(session).lean<CampaignPlanDoc>()
    if (!doc?.nodes.length) return null
    const content = contentOf(doc)
    const known = await CampaignPlanVersions.find({ campaignId, kind: { $in: ["original", "manual", "play"] } }).sort({ version: -1 }).limit(1).session(session).lean<CampaignPlanVersionDoc[]>()
    if (known[0] && isDeepStrictEqual(contentOf(known[0].content), content)) return known[0].version
    const version = await snapshot(viewer, doc.lastVersion + 1, "play", content, session)
    await CampaignPlans.updateOne({ campaignId }, { $set: { lastVersion: version } }, { session, timestamps: false })
    return version
}

const versionDto = (doc: Omit<CampaignPlanVersionDoc, "content">): PlanVersionDto => ({ version: doc.version, kind: doc.kind, name: doc.name, createdAt: doc.createdAt.toISOString(), counts: doc.counts })

export async function listVersions(viewer: JournalViewer): Promise<PlanVersionDto[]> {
    return (await CampaignPlanVersions.find({ campaignId: viewer.campaignId }).select({ content: 0 }).sort({ version: -1 }).lean<CampaignPlanVersionDoc[]>()).map(versionDto)
}

export async function readVersion(viewer: JournalViewer, version: number): Promise<PlanVersionDetailDto> {
    const doc = await CampaignPlanVersions.findOne({ campaignId: viewer.campaignId, version }).lean<CampaignPlanVersionDoc>()
    if (!doc) throw gone()
    // Os fatos partem dos vínculos da versão: o plano de hoje pode não ter mais o item ligado a eles.
    const content = contentOf(doc.content)
    const facts = await readFacts(viewer.campaignId, content)
    return { ...versionDto(doc), ...content, facts, ...(await readReferences(viewer, content, facts)) }
}

export async function saveVersion(campaignId: string, userId: string, revision: number, operation: string, input: PlanVersionInput) {
    const { viewer, version } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).session(session).lean<CampaignPlanDoc>()
        if (doc?.lastOperation === operation) return { viewer, version: null }
        if (!doc?.nodes.length) throw new DomainError(400, "O plano ainda está vazio.", "INVALID_PLAN")
        if (doc.revision !== revision) throw planConflict()
        if (input.kind === "original" && doc.originalVersion !== null) throw new DomainError(409, "O plano original já foi definido e não muda mais. Salve uma versão com nome.", "ORIGINAL_SET")
        if (input.kind === "manual" && (await CampaignPlanVersions.countDocuments({ campaignId: viewer.campaignId, kind: "manual" }).session(session)) >= PLAN_LIMITS.manualVersions) throw new DomainError(400, `O plano guarda até ${PLAN_LIMITS.manualVersions} versões com nome.`, "PLAN_LIMIT")
        const version = await snapshot(viewer, doc.lastVersion + 1, input.kind, contentOf(doc), session, input.kind === "manual" ? input.name : "")
        await CampaignPlans.updateOne({ campaignId: viewer.campaignId, revision }, { $set: { lastVersion: version, lastOperation: operation, ...(input.kind === "original" ? { originalVersion: version } : {}) } }, { session })
        return { viewer, version }
    })
    if (version !== null) {
        await recordAudit({ userId, entidade: "PlanoCampanha", entidadeId: viewer.campaignId, acao: "CRIAR", depois: { action: input.kind === "original" ? "definir-original" : "salvar-versao", version } })
        await notifyPlan(viewer.campaignId, viewer.ownerId)
    }
    return readPlan(viewer)
}

/**
 * Restaurar troca a intenção, não a história: "Aconteceu" e "Agora" continuam como estão nos itens que seguem existindo. O que
 * aconteceu em itens que saem do plano volta para "Vivido fora do plano". Versão de antes da DND-128 não tem história: fica a de hoje.
 */
export function restoredContent(today: PlanContent, stored: StoredPlanContent): PlanContent {
    const saved = contentOf(stored)
    const now = new Map(today.nodes.map((node) => [node.id, node]))
    const told = new Set(saved.nodes.flatMap((node) => now.get(node.id)?.entryId ?? []))
    return {
        ...saved,
        story: stored.story === undefined ? today.story : saved.story,
        nodes: saved.nodes.map((node) => {
            const current = now.get(node.id)
            const entryId = current ? current.entryId : node.entryId && !told.has(node.entryId) ? node.entryId : null
            return { ...node, entryId }
        }),
        currentNodeId: saved.nodes.some((node) => node.id === today.currentNodeId) ? today.currentNodeId : null,
    }
}

export async function restoreVersion(campaignId: string, userId: string, revision: number, operation: string, version: number) {
    const run = () => ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).session(session).lean<CampaignPlanDoc>()
        if (doc?.lastOperation === operation) return { viewer, done: false }
        const saved = await CampaignPlanVersions.findOne({ campaignId: viewer.campaignId, version }).session(session).lean<CampaignPlanVersionDoc>()
        if (!doc || !saved) throw gone()
        if (doc.revision !== revision) throw planConflict()
        const today = contentOf(doc)
        const lastVersion = await snapshot(viewer, doc.lastVersion + 1, "restore", today, session)
        const content = restoredContent(today, saved.content)
        await storePlan(viewer, doc, content, { operation, lastVersion, joins: saved.joins }, session)
        return { viewer, done: true }
    })
    const { viewer, done } = await measurePreparation("plan.restore", run, { skip: ({ done }) => !done })
    if (done) {
        await recordAudit({ userId, entidade: "PlanoCampanha", entidadeId: viewer.campaignId, acao: "RESTAURAR", depois: { action: "restaurar", version, revision: revision + 1 } })
        await notifyPlan(viewer.campaignId, viewer.ownerId)
        await requestDistribution(viewer.campaignId, viewer.ownerId)
    }
    return readPlan(viewer)
}

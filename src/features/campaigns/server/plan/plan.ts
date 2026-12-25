import type { ClientSession } from "mongoose"
import { recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { CampaignModel } from "../../models"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { applyEdit, completePlan, EMPTY_PLAN, linksPlace, PlanError } from "../../plan/commands"
import { PLAN_LIMITS } from "../../plan/constants"
import { planIssues } from "../../plan/reachability"
import type { PlanCommand } from "../../plan/schema"
import type { CampaignPlanDto, PlanContent, PlanEditDto, StoredPlanContent } from "../../plan/types"
import { joinsAfter, joinsOf, type Joins } from "../../session-prep/arrange"
import { requestDistribution } from "../cast/distribution/request"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { followSessions } from "../session-prep/follow"
import { readFacts } from "./facts"
import { notifyPlan } from "./realtime"
import { checkReferences, readReferences } from "./references"
import { snapshot } from "./versions"

/** Leitura e edição do plano da campanha (DND-126). Só o mestre passa por aqui. */

export const planConflict = () => new DomainError(409, "O plano mudou em outra aba. Confira o plano atual antes de salvar.", "REVISION_CONFLICT")
/** O plano é um documento só, e o MongoDB recusa mais de 16 MB: folga para o plano e a cópia dele. */
const MAX_BYTES = 8_000_000

export const contentOf = (doc: StoredPlanContent | null | undefined): PlanContent => (doc ? completePlan(doc) : EMPTY_PLAN)

export async function readPlan(viewer: JournalViewer): Promise<CampaignPlanDto> {
    const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).lean<CampaignPlanDoc>()
    const content = contentOf(doc)
    const facts = await readFacts(viewer.campaignId, content)
    return {
        campaignId: viewer.campaignId,
        revision: doc?.revision ?? 0,
        canEdit: viewer.status === "active",
        originalVersion: doc?.originalVersion ?? null,
        ...content,
        facts,
        ...(await readReferences(viewer, content, facts)),
        issues: planIssues(content),
    }
}

interface Stored {
    operation: string
    lastVersion: number
    originalVersion?: number | null
    /** Sessões que esta gravação uniu a outra: de qual para qual. Somam-se às que o plano já tinha. */
    joined?: Joins
    /** Todas as uniões da versão restaurada, no lugar das do plano. Ausente nas versões de antes da DND-130, que não as guardavam. */
    joins?: Joins
}

export async function storePlan(viewer: Pick<JournalViewer, "campaignId" | "userId">, before: CampaignPlanDoc | null, content: PlanContent, { operation, joined, joins: restored, ...versions }: Stored, session: ClientSession) {
    if (Buffer.byteLength(JSON.stringify(content)) > MAX_BYTES) throw new DomainError(400, "O plano ficou grande demais. Encurte alguns textos.", "PLAN_LIMIT")
    const { campaignId, userId } = viewer
    const joins = { before: before?.joins ?? {}, after: restored ?? joinsAfter(contentOf(before), content, { ...before?.joins, ...joined }) }
    const fields = { ...content, ...versions, joins: joins.after, lastOperation: operation, editedAt: new Date(), updatedBy: userId }
    if (before) {
        await CampaignPlans.updateOne({ campaignId, revision: before.revision }, { $set: fields, $inc: { revision: 1 } }, { session })
        // O roteiro acompanha as sessões unidas ou separadas, seja qual for a tela (DND-130).
        await followSessions(campaignId, userId, contentOf(before), content, joins, session)
    }
    else {
        await CampaignPlans.create([{ campaignId, ...fields, revision: 1 }], { session })
        // Quem confere o plano disputa a escrita dele (`holdPlan`), e o que ainda não existia não disputa: o primeiro grava a campanha.
        await CampaignModel.updateOne({ _id: campaignId }, { $set: { updatedAt: new Date() } }, { session })
    }
}

/** Marcar "Agora" ou "Aconteceu" é o que separa o plano da história: antes da primeira vez, o original é guardado. */
const marks = (command: PlanCommand) => (command.type === "set-current" && command.id !== null) || ((command.type === "add" || command.type === "update") && Boolean(command.changes.entryId))

const applied = (content: PlanContent, commands: PlanCommand[]) => {
    try {
        return applyEdit(content, commands)
    } catch (error) {
        if (error instanceof PlanError) throw new DomainError(400, error.message, error.code)
        throw error
    }
}

/**
 * Edição dentro de uma transação do mestre já aberta: guarda a versão de antes, confere as referências e grava. `operation` com o mesmo valor
 * da última gravação não guarda outra cópia: uma revisão inteira gasta uma versão, e não uma por item.
 */
export async function editPlanIn(viewer: Pick<JournalViewer, "campaignId" | "userId">, doc: CampaignPlanDoc, commands: PlanCommand[], operation: string, session: ClientSession, copy: "auto" | "import" | "reconcile" = "auto"): Promise<number> {
    const before = contentOf(doc)
    const after = applied(before, commands)
    await checkReferences(viewer.campaignId, before, after, session)
    let { lastVersion, originalVersion } = doc
    if (originalVersion === null && commands.some(marks)) originalVersion = lastVersion = await snapshot(viewer, lastVersion + 1, "original", before, session)
    // As de antes da reconstrução (DND-145) e dos ajustes (DND-134) não saem na limpeza das automáticas.
    else if (copy !== "auto" || doc.lastOperation !== operation) lastVersion = await snapshot(viewer, lastVersion + 1, copy, before, session)
    await storePlan(viewer, doc, after, { operation, lastVersion, originalVersion, joined: joinsOf(commands) }, session)
    return doc.revision + 1
}

/** Auditoria e aviso da edição, depois do commit. Só ação, contagem e revisão: nenhum texto do plano vai para a auditoria nem para os logs. */
export async function planEdited(viewer: Pick<JournalViewer, "campaignId" | "userId" | "ownerId">, commands: PlanCommand[], revision: number) {
    const actions: Record<string, number> = {}
    for (const { type } of commands) actions[type] = (actions[type] ?? 0) + 1
    await recordAudit({ userId: viewer.userId, entidade: "PlanoCampanha", entidadeId: viewer.campaignId, acao: "ATUALIZAR", depois: { action: "editar", actions, revision } })
    await notifyPlan(viewer.campaignId, viewer.ownerId)
    // Só o que muda quem está em que cena: escrever um título ou um resumo não redistribui o elenco.
    if (commands.some((command) => ["add", "move", "remove"].includes(command.type) || (command.type === "update" && command.changes.sceneId !== undefined))) await requestDistribution(viewer.campaignId, viewer.ownerId)
}

export async function editPlan(campaignId: string, userId: string, revision: number, operation: string, commands: PlanCommand[]): Promise<PlanEditDto> {
    const saving = ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await CampaignPlans.findOne({ campaignId: viewer.campaignId }).session(session).lean<CampaignPlanDoc>()
        if (doc?.lastOperation === operation) return { viewer, done: false, savedRevision: doc.revision }
        if ((doc?.revision ?? 0) !== revision) throw planConflict()
        const before = contentOf(doc)
        const after = applied(before, commands)
        await checkReferences(viewer.campaignId, before, after, session)
        let lastVersion = doc?.lastVersion ?? 0
        let originalVersion = doc?.originalVersion ?? null
        if (doc && (before.nodes.length || before.story)) {
            if (originalVersion === null && before.nodes.length && commands.some(marks)) originalVersion = lastVersion = await snapshot(viewer, lastVersion + 1, "original", before, session)
            else if (commands.some((command) => command.type === "remove") || Date.now() - doc.editedAt.getTime() > PLAN_LIMITS.idleMs) lastVersion = await snapshot(viewer, lastVersion + 1, "auto", before, session)
        }
        await storePlan(viewer, doc, after, { operation, lastVersion, originalVersion, joined: joinsOf(commands) }, session)
        if (linksPlace(commands)) await (await import("../scene-prep/ground")).markLinked(viewer.campaignId, before, after, session)
        return { viewer, done: true, savedRevision: revision + 1 }
    })
    const { viewer, done, savedRevision } = await saving.catch((error: { code?: number }) => {
        // Duas primeiras gravações ao mesmo tempo: a segunda esbarra na unicidade do plano.
        throw error.code === 11000 ? planConflict() : error
    })
    if (done) await planEdited(viewer, commands, savedRevision)
    return { ...(await readPlan(viewer)), savedRevision }
}

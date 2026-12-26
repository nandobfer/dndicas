import type { ClientSession } from "mongoose"
import mongoose from "mongoose"
import { mergeParts, redoPart, type PartDraft } from "../../chapters/merge"
import { closestOption, settleOptions, withSuggestions } from "../../chapters/options"
import { fitOf, type Fit } from "../../format/budget"
import { openSessions, placesOf, unitsOf } from "../../chapters/preview"
import { draftSessions, fitSessions, heldUnits, orderUnits, sessionUnits, type SessionUnit } from "../../chapters/sessions"
import { timedParts } from "../../chapters/timing"
import { effectivePart, type ChapterPacing, type SessionDraft, type SessionOption } from "../../chapters/types"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import type { PlanContent } from "../../plan/types"
import type { LivedEntries } from "../../plan/view"
import { randomUUID } from "node:crypto"
import { mayRead } from "../materials/access"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { StageError } from "../structure/job"
import { commit, type ChapterJob } from "./job"
import { loadParts, storeParts, type StoredPart } from "./parts"
import { partsNow } from "./state"
import { newPartId, type Generated } from "./stages"

/** Junta o resultado da IA com a proposta como ela está agora (DND-129): o que o mestre decidiu enquanto ela corria continua valendo. */

export const planDocOf = (campaignId: string, session?: ClientSession) => CampaignPlans.findOne({ campaignId }).session(session ?? null).lean<CampaignPlanDoc>()

/** As sessões do plano que a preparação pode reorganizar, com o que o mestre pôs em cada uma. */
export const sessionsIn = (content: PlanContent, chapterId: string, lived: LivedEntries): SessionDraft[] => openSessions(content, chapterId, lived).map((node) => ({ id: node.id, title: node.title, summary: node.summary, covers: sessionUnits(content, node.id).map((unit) => unit.id) }))

export const currentUnits = (parts: readonly StoredPart[], content: PlanContent, chapterId: string, lived: LivedEntries): SessionUnit[] => orderUnits(unitsOf(parts, placesOf(parts, content, chapterId, lived)))

/** As divisões que o mestre mexeu e a do plano, com o que existe agora. */
export function refitOptions(options: readonly SessionOption[], chosen: string | null, units: readonly SessionUnit[], pacing: ChapterPacing): { options: SessionOption[]; chosen: string | null } {
    const byId = new Map(units.map((unit) => [unit.id, unit]))
    const fitted = options.flatMap((option): SessionOption[] => {
        const sessions = fitSessions(option.sessions, units)
        return sessions.length ? [{ ...option, sessions: draftSessions(sessions.map((session) => session.covers), option.sessions, sessions, byId, randomUUID) }] : []
    })
    return { options: fitted, chosen: fitted.some((option) => option.id === chosen) ? chosen : closestOption(fitted, units, pacing) }
}

/** Uma resposta já guardada não passa pela conferência de antes de pagar: o acesso do mestre e a campanha ativa são conferidos de novo ao gravar. */
async function requireAccess({ doc }: ChapterJob) {
    if (!(await mayRead(doc.campaignId, doc.ownerId))) throw new StageError("access", true)
}

/** Devolve como a one-shot coube no tempo dela. */
export async function saveRound(job: ChapterJob, generated: Generated): Promise<Fit | null> {
    const { campaignId, _id: chapterId, config } = job.doc
    return mongoose.connection.transaction(async (session) => {
        await requireAccess(job)
        const content = contentOf(await planDocOf(campaignId, session))
        const lived = await livedEntries(campaignId, content, session)
        const held = heldUnits(content, chapterId, lived)
        const before = partsNow(await loadParts(campaignId, chapterId, session), content, chapterId, lived).parts
        // `mergeParts` devolve as próprias partes, com `applied` junto.
        const parts = mergeParts(before, generated.drafts, (draft) => draft.id ?? newPartId(draft.kind), held) as StoredPart[]
        const units = currentUnits(parts, content, chapterId, lived)
        const existing = sessionsIn(content, chapterId, lived)
        const suggested = settleOptions(generated.divisions, existing, units, randomUUID)
        const mine = job.doc.options.filter((option) => option.origin === "mine")
        const current: SessionOption[] = existing.length ? [{ id: randomUUID(), origin: "current", sessions: existing }] : []
        const kept = refitOptions([...current, ...mine], job.doc.chosen, units, config).options
        await commit(
            job,
            { state: "ready", attempts: 0, gaps: generated.gaps, trimmed: 0, told: generated.told, finishedAt: Date.now(), ...withSuggestions(kept, job.doc.chosen, suggested, units, config) },
            { unset: ["failure", "redo"], bump: true, session },
        )
        await storeParts(campaignId, chapterId, parts, session)
        const { oneShot, pace } = config
        return oneShot ? fitOf(timedParts(units, parts.map((part) => ({ id: part.id, content: effectivePart(part) })), pace), oneShot.total).fit : null
    })
}

export async function saveRedo(job: ChapterJob, id: string, drafts: readonly PartDraft[]) {
    const { campaignId, _id: chapterId, config } = job.doc
    await mongoose.connection.transaction(async (session) => {
        await requireAccess(job)
        const content = contentOf(await planDocOf(campaignId, session))
        const lived = await livedEntries(campaignId, content, session)
        const held = heldUnits(content, chapterId, lived)
        const parts = redoPart(await loadParts(campaignId, chapterId, session), id, drafts, (draft) => newPartId(draft.kind), held) as StoredPart[]
        await commit(job, { state: "ready", attempts: 0, finishedAt: Date.now(), ...refitOptions(job.doc.options, job.doc.chosen, currentUnits(parts, content, chapterId, lived), config) }, { unset: ["failure", "redo"], bump: true, session })
        await storeParts(campaignId, chapterId, parts, session)
    })
}

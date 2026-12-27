import type { ClientSession } from "mongoose"
import { isIntact } from "../../cast/match"
import { issuesOf, lifeProtected, needsDecision, openIssues, provable, recalculate, statedLife, validFix } from "../../cast/issues"
import { castFixOutput } from "../../cast/schema"
import type { CastTrace, SheetIssue } from "../../cast/types"
import type { CastMemberDoc } from "../../models/cast"
import { Npcs } from "../../models/preparation"
import { Tokens } from "../../models/tokens"
import type { StatBlock } from "../npc-create"
import type { Passage } from "../../structure/provenance"
import { LostLease } from "../structure/job"
import { asks, commit, type CastJob } from "./job"
import { fixInstructions, fixPrompt } from "./prompts"

/** Acertar sozinho o PV de uma ficha escrita aqui (DND-181): primeiro a conta, depois um pedido à IA, e só então o mestre. */

/** `paid`: a conta sozinha não resolve, e acertar pede à IA. */
export interface FixPlan {
    paid: boolean
}
type Writable = Pick<CastMemberDoc, "written" | "trace">
const lifeWritten = (issues: readonly SheetIssue[]) => issues.find((issue) => issue.kind === "life")?.written ?? null

const candidate = (doc: CastMemberDoc) =>
    doc.listed && !doc.busy && !!doc.written && (doc.sheet.choice?.kind === "ai" || doc.sheet.choice?.kind === "variant") && !lifeProtected(doc.trace) && issuesOf(doc).some(needsDecision)

/**
 * Quais participantes podem ser corrigidos agora. Ficha em que alguém mexeu, ferida ou posta numa cena fica com o mestre. `again`: conta
 * também quem já teve uma tentativa.
 */
export async function fixesOf(docs: readonly CastMemberDoc[], { again = false, session = null }: { again?: boolean; session?: ClientSession | null } = {}): Promise<Map<string, FixPlan>> {
    const wanted = docs.filter((doc) => candidate(doc) && (again || !doc.fix?.tried))
    const out = new Map<string, FixPlan>()
    if (!wanted.length) return out
    const { campaignId } = wanted[0]!
    const ids = wanted.flatMap((doc) => doc.slots.flatMap((slot) => (slot.state === "ready" && slot.npcId ? [slot.npcId] : [])))
    const [rows, tokens] = await Promise.all([
        Npcs.find({ campaignId, active: true, _id: { $in: ids } }).select({ revision: 1, hpCurrent: 1, hpMax: 1, hpTemp: 1, "statBlock.hitPointsFormula": 1 }).session(session).lean(),
        Tokens.find({ campaignId, $or: [{ "live.npcId": { $in: ids } }, { "draft.npcId": { $in: ids } }, { "base.npcId": { $in: ids } }] }).select({ "live.npcId": 1, "draft.npcId": 1, "base.npcId": 1 }).session(session).lean(),
    ])
    const sheets = new Map(rows.map((row) => [String(row._id), row]))
    const placed = new Set(tokens.flatMap((row) => [row.live, row.draft, row.base].flatMap((token) => (token && "npcId" in token ? [String(token.npcId)] : []))))
    for (const doc of wanted) {
        const slots = doc.slots.filter((slot) => slot.state === "ready")
        const held = slots.map((slot) => sheets.get(slot.npcId ?? ""))
        if (!slots.length || held.some((npc, i) => !npc || !isIntact(npc, slots[i]!.base, placed.has(slots[i]!.npcId!)))) continue
        const open = openIssues({ ...doc, written: doc.written }, held.map((npc) => ({ hpMax: npc!.hpMax, formula: String((npc!.statBlock as { hitPointsFormula?: unknown }).hitPointsFormula ?? "") })))
        if (open.length) out.set(doc._id, { paid: recalculate(doc.written as unknown as StatBlock, lifeWritten(open)) === null })
    }
    return out
}

/**
 * A fórmula certa, ou nulo quando só o mestre pode dizer. Uma falha aqui nunca derruba a ficha, que já está escrita: ela segue com o
 * conflito à vista. Cada autorização do mestre paga no máximo um pedido, e só quando alguma fonte diz qual dos dois PV é o certo.
 */
export async function correct(job: CastJob, block: StatBlock, issue: SheetIssue, { trace, passages }: { trace: readonly CastTrace[]; passages: ReadonlyMap<string, Passage> }): Promise<string | null> {
    if (lifeProtected(trace)) return null
    const counted = recalculate(block, issue.written)
    if (counted) return counted
    // Pedido de antes da DND-181: a estimativa que o mestre viu não incluía a correção.
    if (!job.doc.fix?.allowed) return null
    const stated = statedLife(passages.values(), job.doc.name)
    if (!provable(issue, stated)) {
        await commit(job, { fix: { ...job.doc.fix, tried: true } })
        return null
    }
    let formula: string | null = null
    try {
        const answer = await asks(job)("fix", castFixOutput, {
            instructions: fixInstructions(job.settings.structurer.instructions),
            prompt: fixPrompt({ name: job.doc.name, formula: block.hitPointsFormula, constitution: block.attributes.constitution, challengeRating: String(block.challengeRating ?? ""), issue }, passages),
        })
        if (validFix(issue, answer.hitPointsFormula, stated)) formula = answer.hitPointsFormula
    } catch (error) {
        if (error instanceof LostLease || job.signal.aborted) throw error
    }
    await commit(job, { fix: { ...job.doc.fix, allowed: true, tried: true } })
    return formula
}

export const problemOf = ({ written, trace, ...doc }: Writable & Pick<CastMemberDoc, "issues" | "warnings" | "resolved">): SheetIssue | null =>
    written && !lifeProtected(trace) ? (issuesOf(doc).find(needsDecision) ?? null) : null

import { DomainError } from "@/lib/api/route"
import { findingOf, findingsAbout, findingsIn, inScope } from "../../coherence/check"
import type { CheckInput, DecisionInput } from "../../coherence/schema"
import type { Finding } from "../../coherence/types"
import { coherenceChecks, coherenceDecisions, type CheckedFinding } from "../../models/coherence"
import { reconcileRequests } from "../../models/reconcile"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { coherenceConflict } from "./queue"
import { auditCoherence, notifyCoherence } from "./realtime"
import { loadCoherence } from "./source"

/** As decisões do mestre sobre os achados (DND-143). Elas nunca mudam a preparação. */
export const findingGone = () => new DomainError(409, "Este achado mudou ou já foi resolvido. Confira como está agora.", "FINDING_GONE")

/**
 * Guarda o que há agora, para dizer depois o que surgiu e o que se resolveu. Com `key`, só rodam as regras que alcançam esse achado e só o marco
 * dele, dos que têm a mesma causa e dos mesmos itens é refeito: o resto continua comparado com a verificação de antes. Vale também para o que já
 * foi corrigido.
 */
export async function check(master: Master, { key }: CheckInput) {
    const { campaignId, userId } = master
    const at = Date.now()
    const { context } = await loadCoherence(campaignId)
    const marks = (rows: readonly Finding[]) => rows.map(({ key, title, root, targets }): CheckedFinding => ({ key, title, root, targets, at }))
    let found = 0
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const last = await coherenceChecks().findOne({ _id: campaignId }, { session })
        const save = async (findings: CheckedFinding[], before: CheckedFinding[] | null, whole = at) => void (await coherenceChecks().replaceOne({ _id: campaignId }, { at: whole, findings, before }, { upsert: true, session }))
        const all = () => {
            const rows = marks(findingsIn(context))
            found = rows.length
            return rows
        }
        if (!key) return save(all(), last?.findings ?? null)
        const now = findingOf(context, key)
        const same = (row: CheckedFinding) => row.key === key
        const [sent] = await reconcileRequests().find({ campaignId, finding: key }, { session }).sort({ at: -1 }).limit(1).toArray()
        // Como está agora, como estava na verificação e como foi encaminhado: a causa pode ter mudado no meio.
        const known = [...(now ? marks([now]) : []), ...(last?.findings.filter(same) ?? []), ...(last?.before?.filter(same) ?? []), ...(sent ? [{ key, title: sent.title, root: sent.root ?? key, targets: sent.targets, at: sent.at }] : [])]
        if (!known.length) throw findingGone()
        // Corrigido antes de entrar numa verificação: passa a constar entre os resolvidos.
        const solved = now || last?.findings.some(same) ? [] : [known[0]!]
        // Sem um marco anterior não há o que preservar.
        if (!last) {
            const rows = all()
            return save(rows, solved.length ? [...rows, ...solved] : null)
        }
        const inside = (row: CheckedFinding) => inScope(known, row)
        const outside = (rows: readonly CheckedFinding[]) => rows.filter((row) => !inside(row))
        const live = marks(findingsAbout(context, known))
        found = live.length
        await save([...outside(last.findings), ...live], [...outside(last.before ?? last.findings), ...last.findings.filter(inside), ...solved], last.at)
    })
    await auditCoherence(userId, campaignId, { action: "verificar", achados: found, ...(key ? { achado: key } : {}) })
    await notifyCoherence(campaignId, userId)
}

export async function decide(master: Master, input: DecisionInput) {
    const { campaignId, userId } = master
    const _id = `${campaignId}:${input.key}`
    const finding = input.ignore ? findingsIn((await loadCoherence(campaignId)).context).find((row) => row.key === input.key) : null
    if (input.ignore && finding?.stamp !== input.stamp) throw findingGone()
    await ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const now = await coherenceDecisions().findOne({ _id }, { session })
        // O mesmo pedido de novo: já está como o mestre quer.
        if (input.ignore ? now?.stamp === input.stamp && now.reason === input.reason : !now) return
        if ((now?.revision ?? 0) !== input.revision) throw coherenceConflict()
        if (!input.ignore) return void (await coherenceDecisions().deleteOne({ _id }, { session }))
        await coherenceDecisions().replaceOne({ _id }, { campaignId, key: input.key, title: finding!.title, stamp: input.stamp, reason: input.reason, revision: input.revision + 1, by: userId, at: Date.now() }, { upsert: true, session })
    })
    await auditCoherence(userId, campaignId, { action: input.ignore ? "ignorar" : "reabrir", achado: input.key })
    await notifyCoherence(campaignId, userId)
}

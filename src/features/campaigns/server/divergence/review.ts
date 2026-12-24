import type { z } from "zod"
import { DomainError } from "@/lib/api/route"
import type { matchDecisionSchema, VerdictDecisionInput } from "../../divergence/schema"
import { divergenceDecisions, type DivergenceDecisionDoc } from "../../models/divergences"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { holdDivergences } from "./hold"
import { divergenceConflict } from "./queue"
import { auditDivergences, notifyDivergences } from "./realtime"
import { toResult } from "./queries"
import { loadDivergenceSource } from "./source"

/** Decisões do mestre (DND-133). Nenhuma delas toca no plano, no diário ou nas partidas. */
const gone = (what: string) => new DomainError(409, `${what} não existe mais. Confira como está agora.`, "GONE")

type Choice = Pick<Extract<DivergenceDecisionDoc, { kind: "match" }>, "kind" | "key" | "unitId" | "way" | "cleared"> | Pick<Extract<DivergenceDecisionDoc, { kind: "verdict" }>, "kind" | "key" | "verdict">
/** Uma decisão por fato ou divergência. `revision` 0: ainda não havia nenhuma. */
async function decide(master: Master, revision: number, operation: string, choice: Choice, stamp: string) {
    const { campaignId, userId } = master
    const _id = `${campaignId}:${choice.kind}:${choice.key}`
    const { viewer, changed } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const known = await divergenceDecisions().findOne({ _id }, { session })
        if (known?.operation === operation) return { viewer, changed: false }
        if ((known?.revision ?? 0) !== revision) throw divergenceConflict()
        await holdDivergences(campaignId, session)
        const { kind, key, ...value } = choice
        await divergenceDecisions().updateOne({ _id }, { $set: { ...value, stamp, operation, revision: revision + 1, updatedAt: Date.now(), updatedBy: userId }, $setOnInsert: { kind, key, campaignId } } as never, { upsert: true, session })
        return { viewer, changed: true }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? divergenceConflict() : error
    })
    if (!changed) return
    await auditDivergences(userId, campaignId, { action: choice.kind === "match" ? (choice.cleared ? "desfazer-correspondencia" : "corrigir-correspondencia") : choice.verdict ? (choice.verdict === "dismissed" ? "descartar" : "reconhecer") : "desfazer-decisao" })
    await notifyDivergences(campaignId, viewer.ownerId)
}

export async function decideMatch(master: Master, revision: number, operation: string, input: z.output<typeof matchDecisionSchema>) {
    const source = await loadDivergenceSource(master.campaignId)
    const match = toResult(source).matches.find((row) => row.factId === input.factId)
    if (!match) throw gone("Este fato")
    const unitId = input.action === "set" ? input.unitId : null
    if (unitId && !source.current.nodes.some((node) => node.id === unitId) && !source.pieces.some((piece) => piece.id === unitId)) throw gone("O item escolhido")
    await decide(master, revision, operation, { kind: "match", key: input.factId, unitId, way: input.action === "set" ? input.way : "is", cleared: input.action === "clear" }, match.stamp)
}

export async function decideVerdict(master: Master, revision: number, operation: string, { key, verdict }: VerdictDecisionInput) {
    const divergence = toResult(await loadDivergenceSource(master.campaignId)).divergences.find((row) => row.key === key)
    if (!divergence) throw gone("Esta divergência")
    if (verdict === "accepted" && ["world", "relation"].includes(divergence.kind)) throw new DomainError(400, "Só uma mudança de caminho pode ser reconhecida como caminho alternativo.")
    await decide(master, revision, operation, { kind: "verdict", key, verdict }, divergence.stamp)
}

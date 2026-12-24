import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ARC_LIMITS as L } from "../../arcs/constants"
import type { ClockInput } from "../../arcs/schema"
import type { Trigger } from "../../arcs/types"
import { arcReadings, clocks, type ClockDoc } from "../../models/arcs"
import { JournalEntries } from "../../models/journal"
import type { Master } from "../materials/access"
import { arcFactsChanged } from "./queue"
import { arcConflict, arcGone, checkLinks, writeStory } from "./write"

/** Relógios (DND-141). O quanto cada um avançou não fica aqui: vem das decisões do mestre. */

/**
 * O gatilho só conta do momento em que nasce. Mudar o intervalo ou o relógio que ele espera faz dele outro: o que já foi aceito com o
 * antigo fica, e a conta recomeça.
 */
async function triggersOf(input: ClockInput, before: ClockDoc | null, seq: number, campaignId: string, session: ClientSession): Promise<Trigger[]> {
    const old = new Map(before?.triggers.map((trigger) => [trigger.id, trigger]))
    const fresh = input.triggers.some((trigger) => trigger.kind === "fact" && old.get(trigger.id)?.kind !== "fact")
    const known = fresh ? (await JournalEntries.distinct("_id", { campaignId, deletedAt: null, happened: true }).session(session)).map(String) : []
    return input.triggers.map((trigger): Trigger => {
        const was = old.get(trigger.id)
        const id = was ? randomUUID() : trigger.id
        if (trigger.kind === "time") return was?.kind === "time" && was.every === trigger.every ? { ...was, step: trigger.step } : { ...trigger, id, since: seq, at: Date.now() }
        if (trigger.kind === "clock") return was?.kind === "clock" && was.clockId === trigger.clockId ? { ...was, step: trigger.step } : { ...trigger, id }
        return was?.kind === "fact" ? { ...was, text: trigger.text, step: trigger.step } : { ...trigger, id, known }
    })
}

export async function saveClock(master: Master, id: string, revision: number | null, operation: string, input: ClockInput) {
    let ownerId = ""
    await writeStory(master, operation, { action: revision === null ? "criar-relogio" : "editar-relogio", id }, async ({ viewer: { campaignId, ownerId: owner }, session, seq }) => {
        ownerId = owner
        const before = await clocks().findOne({ _id: id }, { session })
        if (revision === null ? before : before?.campaignId !== campaignId) throw revision === null ? arcConflict() : arcGone("Este relógio")
        if (before && before.revision !== revision) throw arcConflict()
        await checkLinks(campaignId, { arcId: input.arcId }, before, session)
        if (new Set(input.triggers.map((trigger) => trigger.id)).size !== input.triggers.length) throw new DomainError(400, "Há gatilhos repetidos.")
        const kept = new Set(before?.triggers.flatMap((trigger) => (trigger.kind === "clock" ? [trigger.clockId] : [])))
        const others = [...new Set(input.triggers.flatMap((trigger) => (trigger.kind === "clock" && !kept.has(trigger.clockId) ? [trigger.clockId] : [])))]
        if (others.includes(id)) throw new DomainError(400, "Um relógio não pode esperar por ele mesmo.")
        if (others.length && (await clocks().countDocuments({ campaignId, _id: { $in: others } }, { session })) !== others.length) throw arcGone("O relógio de um gatilho")
        if (!before && (await clocks().countDocuments({ campaignId }, { session })) >= L.clocks) throw new DomainError(400, `A campanha guarda no máximo ${L.clocks} relógios.`, "LIMIT")
        const triggers = await triggersOf(input, before, seq, campaignId, session)
        const now = Date.now()
        if (!before) return void (await clocks().insertOne({ _id: id, campaignId, ...input, triggers, revision: 1, createdAt: now, updatedAt: now }, { session }))
        await clocks().updateOne({ _id: id }, { $set: { ...input, triggers, updatedAt: now }, $inc: { revision: 1 } }, { session })
        // O que a IA achou com o texto antigo, ou para um gatilho que saiu, não vale mais.
        const same = new Set(triggers.flatMap((trigger) => (trigger.kind === "fact" && before.triggers.some((old) => old.id === trigger.id && old.kind === "fact" && old.text === trigger.text) ? [trigger.id] : [])))
        await arcReadings().deleteMany({ campaignId, kind: "trigger", clockId: id, triggerId: { $nin: [...same] } }, { session })
    })
    // Um gatilho por fato novo só tem o que ler quando algo acontecer; um texto corrigido pode valer para o que já aconteceu.
    if (ownerId && revision !== null && input.triggers.some((trigger) => trigger.kind === "fact")) await arcFactsChanged(master.campaignId, ownerId)
}

/** As decisões dele ficam no histórico. Quem esperava por ele deixa de ter o que esperar. */
export async function removeClock(master: Master, id: string, revision: number, operation: string) {
    await writeStory(master, operation, { action: "excluir-relogio", id }, async ({ viewer: { campaignId }, session }) => {
        if (!(await clocks().deleteOne({ _id: id, campaignId, revision }, { session })).deletedCount) throw arcConflict()
        await arcReadings().deleteMany({ campaignId, kind: "trigger", clockId: id }, { session })
    })
}

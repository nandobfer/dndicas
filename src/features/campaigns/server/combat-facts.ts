import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import type { Command, Fight } from "../combat/schema"
import { Combats } from "../models/combats"
import { CombatFacts, type CombatFact, type HpSource } from "../models/combat-facts"

/** Registro dos fatos do combate (DND-103), sempre dentro da transação da própria mudança: desfeita, o fato também some. */

export type Life = { hpCurrent?: number | null; hpTemp?: number | null }
export const lifeOf = (life: Life) => ({ hp: life.hpCurrent ?? 0, temp: life.hpTemp ?? 0 })

export async function recordHp(
    campaignId: string,
    actor: { key: string; name: string; member?: string | null },
    source: HpSource,
    before: { hp: number; temp: number },
    after: { hp: number; temp: number },
    session: ClientSession,
    operation: string = randomUUID(),
) {
    if (before.hp === after.hp && before.temp === after.temp) return
    const fight = (await Combats.findOne({ campaignId }).session(session).lean())?.fight
    const running = fight?.status === "running"
    const fact: CombatFact = { campaignId, operation, kind: "hp", at: new Date(), encounter: running ? fight.encounter : "", round: running ? fight.round : 0, ...actor, member: actor.member ?? null, source, before, after }
    await new CombatFacts(fact).save({ session })
}

/** Início, fim e virada de rodada, comparando a luta antes e depois do comando. */
export async function recordFight(campaignId: string, operation: string, action: Command["action"], before: Pick<Fight, "status" | "encounter" | "round" | "slots">, after: Fight, names: Map<string, string>, session: ClientSession) {
    const actors = (fight: Pick<Fight, "slots">) => fight.slots.map((slot) => ({ key: slot.key, name: names.get(slot.key) ?? "" }))
    const base = { campaignId, operation, at: new Date() }
    let fact: CombatFact | null = null
    if (action === "start") fact = { ...base, kind: "start", encounter: after.encounter, round: after.round, actors: actors(after) }
    else if (action === "end" && before.status === "running") fact = { ...base, kind: "end", encounter: before.encounter, round: before.round, actors: actors(before) }
    else if (before.status === "running" && after.status === "running" && before.round !== after.round) fact = { ...base, kind: "round", encounter: after.encounter, round: after.round }
    if (fact) await new CombatFacts(fact).save({ session })
}

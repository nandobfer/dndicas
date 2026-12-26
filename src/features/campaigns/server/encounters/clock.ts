import type { Fight } from "../../combat/schema"
import type { FightClock } from "../../encounters/duration"
import { CombatFacts } from "../../models/combat-facts"

/** Quando a luta e a rodada de agora começaram (DND-177), pelos fatos do combate. Nulo: a luta é de antes deles. */
export async function fightClock(campaignId: string, { encounter, round }: Pick<Fight, "encounter" | "round">): Promise<FightClock | null> {
    const facts = await CombatFacts.find({ campaignId, encounter, kind: { $in: ["start", "round"] } }).select("kind round at").sort({ at: 1 }).lean()
    const startedAt = facts.find((fact) => fact.kind === "start")?.at.getTime()
    if (startedAt === undefined) return null
    // Voltar e avançar repete a rodada: vale a última vez que ela começou.
    return { startedAt, roundAt: facts.filter((fact) => fact.kind === "round" && fact.round === round).at(-1)?.at.getTime() ?? startedAt }
}

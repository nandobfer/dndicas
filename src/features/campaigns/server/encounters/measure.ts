import { CombatFacts } from "../../models/combat-facts"
import { encounters } from "../../models/encounters"
import { plays } from "../../models/plays"
import { timeOf } from "../../play/pacing"
import { paceOf } from "../plays/pacing"
import type { PlayPace } from "../../play/types"
import { countEncounterEnd, firstOutcome, measuring } from "../telemetry"

/** Minutos de jogo entre o início e o fim da luta, sem as pausas. */
export const fightMinutes = (pace: Pick<PlayPace, "track" | "legacy">, from: number, to: number) => (timeOf(pace, to).total - timeOf(pace, from).total) / 60_000

/**
 * Quanto a luta durou, comparado ao meio da faixa estimada no início (DND-177). Quem chama é o fim do combate, por qualquer caminho: o
 * desfecho pode ser registrado antes, com a luta ainda correndo. Uma vez por luta e só dentro da mesma partida: fora dela, não se sabe o
 * que foi pausa. A luta que juntou dois encontros não mede nenhum deles.
 */
export async function measureFightEnd(campaignId: string, combat: string) {
    if (!measuring()) return
    try {
        const over = await CombatFacts.findOne({ campaignId, encounter: combat, kind: "end" }).select("at").sort({ at: -1 }).lean()
        if (!over) return
        const [doc, ...others] = await encounters().find({ campaignId, "started.combat": combat }, { projection: { started: 1 }, limit: 2 }).toArray()
        const started = doc?.started
        if (!started?.estimate || started.joined || others.length) return
        const from = started.at.getTime()
        const play = await plays().findOne({ campaignId, status: "open", startedAt: { $lte: from } }, { projection: { pace: 1, status: 1, startedAt: 1 } })
        const pace = play && paceOf(play)
        if (!pace || !(await firstOutcome("encounter", campaignId, `${doc!._id}:${combat}`))) return
        const { min, max } = started.estimate
        countEncounterEnd(fightMinutes(pace, from, over.at.getTime()) - (min + max) / 2)
    } catch {
        // A coleta nunca interrompe o jogo.
    }
}

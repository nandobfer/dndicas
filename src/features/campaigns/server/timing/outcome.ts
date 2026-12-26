import { CampaignModel } from "../../models"
import { timingRevisions } from "../../models/timing"
import { isComparable } from "../../timing/compare"
import type { TimingDto } from "../../timing/types"
import { campaignFailure, firstOutcome, measuring } from "../telemetry"
import { countItems, countPreparation, countTimingOutcome } from "../preparation-telemetry"
import { finishedScenes } from "./family"

/** Sinais da comparação de durações (DND-180). Só a coleta lê e grava aqui: desligada ou com falha, nada muda para o mestre. */

const MINUTE = 60_000

/** A abertura da comparação, uma vez por pedido e resultado. Atualizar sozinha não chega com `X-Operation` e não conta. */
export async function measureTiming(campaignId: string, operation: string | null, run: () => Promise<TimingDto>): Promise<TimingDto> {
    if (!operation || !measuring()) return run()
    const started = performance.now()
    const count = async (result: "ok" | "partial" | "refused" | "error", seconds: number) => {
        // Sem o banco para dizer que é a primeira vez, o reenvio contaria de novo: melhor perder o sinal.
        if (!(await firstOutcome("timing", campaignId, `${operation}:${result}`, false))) return false
        countPreparation("adventure.timing", result, seconds)
        return true
    }
    const took = () => (performance.now() - started) / 1000
    try {
        const timing = await run()
        const seconds = took()
        const samples = timing.sessions.flatMap((session) => session.scenes.flatMap((scene) => scene.samples))
        const measured = samples.filter(isComparable).length
        const unmeasured = samples.filter((sample) => sample.state === "unmeasured").length
        if (await count(unmeasured ? "partial" : "ok", seconds)) {
            countItems("timing", "measured", measured)
            countItems("timing", "unmeasured", unmeasured)
        }
        return timing
    } catch (error) {
        await count(campaignFailure(error) === "error" ? "error" : "refused", took())
        throw error
    }
}

/** A cena com duração revista foi jogada até o fim: a estimativa nova ficou mais perto do real do que a de antes? Uma vez por revisão. */
export async function measureRevised(campaignId: string) {
    if (!measuring()) return
    try {
        const campaign = await CampaignModel.findById(campaignId).select("ownerId").lean()
        if (!campaign || !(await timingRevisions().findOne({ ownerId: campaign.ownerId }, { projection: { _id: 1 } }))) return
        for (const { identity, planned, played, at } of await finishedScenes(campaignId)) {
            const doc = await timingRevisions().find({ ownerId: campaign.ownerId, "scenes.identity": identity, at: { $lte: at } }).sort({ at: -1 }).limit(1).next()
            const scene = doc?.scenes.find((row) => row.identity === identity)
            // Outra estimativa valia naquela noite: esta não foi posta à prova.
            if (!scene || scene.from === null || scene.measured || scene.to !== planned) continue
            const saved = await timingRevisions().updateOne({ _id: doc!._id, scenes: { $elemMatch: { id: scene.id, measured: { $exists: false } } } }, { $set: { "scenes.$.measured": true } })
            if (!saved.modifiedCount) continue
            const [before, after] = [scene.from, scene.to].map((minutes) => Math.abs(played / MINUTE - minutes)) as [number, number]
            countTimingOutcome(after < before ? "closer" : after > before ? "farther" : "same")
        }
    } catch {
        // A coleta nunca interrompe o encerramento.
    }
}

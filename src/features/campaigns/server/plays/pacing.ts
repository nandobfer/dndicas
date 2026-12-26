import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { effectivePacing } from "../../format/view"
import { CampaignModel } from "../../models"
import type { CampaignPlanDoc } from "../../models/plan"
import type { PlayDoc } from "../../models/plays"
import { legacyPace, PACE_LIMITS, paceScenes, readPacing, suggestedPace } from "../../play/pacing"
import type { PaceSettings, PlayPace } from "../../play/types"
import { planTree } from "../../plan/tree"
import { planningOf } from "../defaults"
import { contentOf } from "../plan/plan"
import { targetOf } from "../../session-routes/effective"
import { routeIn, type UsedScript } from "./access"

/** Ritmo da partida no servidor (DND-172). Nada daqui vai para o jogador, o diário, a análise ou a biblioteca. */

/** A linha do tempo guardada. Uma partida aberta antes dela começa a ter uma; a que já estava encerrada fica sem. */
export const paceOf = ({ pace, status, startedAt }: Pick<PlayDoc, "pace" | "status" | "startedAt">): PlayPace | undefined => pace ?? (status === "open" ? legacyPace(startedAt) : undefined)

/** Duração de uma noite no plano. */
export const plannedMinutes = async (campaignId: string, plan: CampaignPlanDoc | null) => effectivePacing(plan?.pacing, planningOf(await CampaignModel.findById(campaignId).select("format defaults").lean()).defaults.minutes)?.minutes ?? null

/** O ajuste oferecido, e se ele já vale ao começar: só na one-shot com duração definida. */
export async function initialPace(campaignId: string, sessionId: string | null, plan: CampaignPlanDoc | null, script: UsedScript, session?: ClientSession): Promise<{ suggested: PaceSettings; auto: boolean }> {
    const { format, defaults } = planningOf(await CampaignModel.findById(campaignId).select("format defaults").session(session ?? null).lean())
    const planned = effectivePacing(plan?.pacing, defaults.minutes)?.minutes ?? null
    const minutes = script.route ? targetOf(script.route, planned) : planned
    const last = planTree(contentOf(plan)).sequence.filter((node) => node.kind === "session").at(-1)?.id === sessionId
    return { suggested: suggestedPace({ format, minutes, last, scenes: paceScenes(script.scenes, script.blocks, routeIn(script)) }), auto: format === "one_shot" && minutes !== null }
}

/** O ajuste pronto para gravar: sem cenas que saíram do roteiro e com uma hora de término possível. */
export function checkedSettings(settings: PaceSettings, { startedAt }: Pick<PlayDoc, "startedAt">, { scenes }: UsedScript, now: number): PaceSettings {
    const { end, climax, reserves } = settings
    if (end?.type === "clock" && (end.at < startedAt || end.at > now + PACE_LIMITS.ahead * 60_000)) throw new DomainError(400, "Escolha uma hora de término dentro das próximas 24 horas.")
    const known = new Set(scenes.map((scene) => scene.id))
    return { ...settings, climax: climax && known.has(climax) ? climax : null, reserves: Object.fromEntries(Object.entries(reserves).filter(([id]) => known.has(id))) }
}

/** Quanto a partida acabou antes (positivo) ou depois do combinado, em ms. `null`: o término não foi combinado. */
export const endDifference = (pace: PlayPace, endedAt: number) => readPacing({ pace, marks: {}, scenes: [], endedAt }, endedAt).remaining

import { z } from "zod"
import { COPY_LIMITS } from "../adventures/constants"
import { CHAPTER_LIMITS } from "../chapters/constants"
import { CAMPAIGN_FORMATS, FORMAT_LEVELS, GROUP_EXPERIENCES } from "./constants"

const { min, max } = CHAPTER_LIMITS.minutes
export const sessionMinutesSchema = z.number().int().min(min, `Use pelo menos ${min} minutos.`).max(max, `Use até ${max / 60} horas.`)
const between = (last: number) => {
    const message = `De 1 a ${last}.`
    return z.number(message).int(message).min(1, message).max(last, message)
}
const SESSIONS = "Use um número inteiro, a partir de 1."

export const campaignFormatSchema = z.enum(CAMPAIGN_FORMATS)
/** O que o mestre prevê para o jogo. Nulo é "não sei": a tela nunca inventa um valor no lugar. */
export const campaignDefaultsSchema = z.strictObject({
    sessions: z.number(SESSIONS).int(SESSIONS).min(1, SESSIONS).nullable(),
    minutes: sessionMinutesSchema.nullable(),
    players: between(COPY_LIMITS.party).nullable(),
    level: between(FORMAT_LEVELS).nullable(),
    experience: z.enum(GROUP_EXPERIENCES).nullable(),
})
export type CampaignDefaults = z.infer<typeof campaignDefaultsSchema>
export const EMPTY_DEFAULTS: Readonly<CampaignDefaults> = { sessions: null, minutes: null, players: null, level: null, experience: null }

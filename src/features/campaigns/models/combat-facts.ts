import { Schema, model, models, type Model } from "mongoose"

/**
 * Fatos do combate (DND-103): a luta é zerada ao encerrar e `CombatOps` não guarda valores, então o que a análise da
 * sessão precisa (início, fim, rodadas e pontos de vida antes e depois) fica aqui. Só o servidor e o mestre leem: a vida
 * dos NPCs é privada. O atacante não é registrado pela mesa, portanto só existe dano SOFRIDO.
 */
export type CombatFactKind = "start" | "end" | "round" | "hp"
export type HpSource = "damage" | "heal" | "set"
export type CombatFact = {
    campaignId: string
    operation: string
    kind: CombatFactKind
    at: Date
    /** Luta em andamento; vazio quando a vida mudou fora do combate. */
    encounter: string
    round: number
    /** `character:<id>` ou `npc:<id>`, com o nome do momento. */
    key?: string
    name?: string
    member?: string | null
    source?: HpSource
    before?: { hp: number; temp: number }
    after?: { hp: number; temp: number }
    actors?: { key: string; name: string }[]
}

const life = { hp: Number, temp: Number }
const schema = new Schema<CombatFact>(
    {
        campaignId: { type: String, required: true },
        operation: { type: String, required: true },
        kind: { type: String, required: true },
        at: { type: Date, required: true },
        encounter: { type: String, default: "" },
        round: { type: Number, default: 0 },
        key: String,
        name: String,
        member: String,
        source: String,
        before: { type: new Schema(life, { _id: false }) },
        after: { type: new Schema(life, { _id: false }) },
        actors: { type: [{ _id: false, key: String, name: String }], default: undefined },
    },
    { collection: "campaign_combat_facts" },
)
schema.index({ campaignId: 1, operation: 1, kind: 1 }, { unique: true })
schema.index({ campaignId: 1, at: 1 })

export const CombatFacts = (models.CampaignCombatFact as Model<CombatFact>) || model<CombatFact>("CampaignCombatFact", schema)

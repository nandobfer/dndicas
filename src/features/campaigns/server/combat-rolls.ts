import type { ClientSession } from "mongoose"
import { roster, project } from "./combat-dto"
import { compose } from "../combat/rolls"
import type { Linked } from "../combat/schema"
import { step } from "../combat/rules"
import { saveFight } from "./combat"
import { Characters, Npcs } from "../models/preparation"
import { invalid } from "./preparation"

export async function resolveRoll(
    campaignId: string,
    sceneId: string,
    memberId: string,
    owner: boolean,
    input: Linked,
    session: ClientSession,
) {
    // O total entra na ordem de combate, que a mesa vê: esta rolagem não tem outro destino.
    if (input.encounter && input.to) throw invalid()
    const data = await roster(campaignId, sceneId, session),
        { fight, dex } = data
    const row = project(data, memberId, owner, 0).actors.find((a) => a.key === input.key)
    const token = data.links.get(input.key)?.find((t) => t.visible && row?.tokens.includes(t.id))
    // Em segredo, o mestre também rola pela criatura sem token público: só ele lê o registro.
    const hidden = owner && input.to?.visibility === "secret"
    if (!row || (!token && !hidden) || row.revision !== input.revision || (input.encounter && input.encounter !== fight.encounter)) throw invalid()
    const filter = { campaignId, _id: input.key.split(":")[1], active: true, revision: input.revision }
    const char = row.kind === "character" ? await Characters.findOne(filter).session(session).lean() : null
    const npc = row.kind === "npc" ? await Npcs.findOne(filter).session(session).lean() : null
    const roll = char ? compose(input, char) : npc ? compose(input, { monster: npc.statBlock }) : null
    if (!roll) throw invalid()
    return {
        ...roll,
        label: roll.label,
        // A rolagem de ficha sai pela criatura rolada, que já é um token público ligado ao combatente.
        author: token?.name.trim() || (hidden ? row.name.trim() : "") || undefined,
        async apply(total: number, user: string) {
            if (input.encounter && input.roll === "initiative" && row.initiative === null) {
                if (!step(fight, { action: "initiative", key: input.key, total }, dex, "")) throw invalid()
                await saveFight(campaignId, fight, user, session)
            }
        },
    }
}

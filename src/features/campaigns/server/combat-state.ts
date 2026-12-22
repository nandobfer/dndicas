import type { ClientSession } from "mongoose"
import { Characters, Npcs } from "../models/preparation"
import { adjust } from "../combat/rules"
import type { Change } from "../combat/schema"
import { npcAccess } from "./npcs"
import { characterAccess } from "./characters"
import { missing } from "./access"
import { conflict, invalid } from "./preparation"
import { lifeOf, recordHp } from "./combat-facts"

export async function updateState(
    campaignId: string,
    who: { owner: boolean; memberId: string; actor: string },
    key: string,
    revision: number,
    c: Change,
    session: ClientSession,
    operation?: string,
) {
    const [kind, id] = key.split(":"),
        filter = { campaignId, _id: id, active: true }
    const doc = kind === "character" ? await Characters.findOne(filter).session(session) : await Npcs.findOne(filter).session(session)
    if (!doc) throw missing()
    const char = "sheet" in doc
    if (!(char ? characterAccess(who.owner, who.memberId, doc.memberId) : npcAccess({ ...who, editable: true }, doc).edit)) throw missing()
    const life = char ? doc.sheet : doc
    const before = lifeOf(life)
    if (c.action === "damage" || c.action === "heal") {
        if (!adjust(life, c.action === "damage" ? -c.amount : c.amount)) throw invalid()
    } else {
        if (doc.revision !== revision) throw conflict()
        if (c.action === "focus") doc.focus = c.spell
        if (c.action === "condition") {
            if (char && c.name === "exhaustion") doc.sheet.exhaustion = c.enabled ? Math.max(1, doc.sheet.exhaustion || 0) : 0
            else
                doc.conditions = c.enabled
                    ? [...new Set([...(doc.conditions ?? []), c.name])]
                    : (doc.conditions ?? []).filter((k) => k !== c.name)
        }
        if (c.action === "set") {
            const f = c.fields
            if (!char && Object.keys(f).some((k) => !["hpCurrent", "hpTemp", "hpMax"].includes(k))) throw invalid()
            if ((f.hpCurrent ?? 0) < 0 || (f.hpMax ?? 1) < 1 || (!char && (f.hpMax === null || f.hpCurrent === null))) throw invalid()
            if ([...Object.values(f.spellSlots ?? {}), ...(f.resourceCharges ?? [])].some((r) => r.used > r.total)) throw invalid()
            life.set(f)
            if (life.hpMax && life.hpCurrent != null) life.hpCurrent = Math.min(life.hpCurrent, life.hpMax)
        }
    }
    doc.updatedBy = who.actor
    doc.revision++
    await doc.save({ session })
    if (c.action === "damage" || c.action === "heal" || c.action === "set") {
        const name = (char ? doc.sheet.name : doc.statBlock.name) ?? ""
        await recordHp(campaignId, { key, name, member: char ? doc.memberId : null }, c.action, before, lifeOf(life), session, operation)
    }
    return {
        revision: doc.revision,
        member: char ? doc.memberId : doc.permissions?.read ? doc.controllerMemberId : null,
        kind: char ? ("characters" as const) : ("npcs" as const),
    }
}

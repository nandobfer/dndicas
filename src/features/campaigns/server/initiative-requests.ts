import type { ClientSession } from "mongoose"
import type { Fight } from "../combat/schema"
import { CheckRequests, type RecordCheck } from "../models/check-requests"
import { Combats } from "../models/combats"
import { Tokens } from "../models/tokens"
import { visible } from "../tokens/permissions"
import type { CheckChange } from "./checks"
import { shareTable } from "./floors/hub"

/** O pedido só vale para o encontro em que foi feito e enquanto a posição na ordem espera um valor. */
export function awaitsInitiative(fight: Fight | undefined, encounter: string | undefined, characterId: string) {
    if (!fight || !encounter || fight.status === "ended" || fight.encounter !== encounter) return false
    return fight.slots.some((slot) => slot.key === `character:${characterId}` && slot.total === null)
}

/** Confere se o personagem ainda pode receber o pedido. Devolve o que impede, ou nada. */
export async function initiativeBlock(
    { campaignId, sceneId }: { campaignId: string; sceneId: string },
    { characterId, memberId, encounter }: { characterId: string; memberId: string; encounter: string },
    session: ClientSession,
) {
    // Disputa a escrita com `saveFight` e com outro pedido igual: quem perde relê a ordem e os pedidos no retry do Mongo.
    await Combats.updateOne({ campaignId }, { $currentDate: { updatedAt: true } }, { session, timestamps: false })
    const fight = (await Combats.findOne({ campaignId }).session(session).lean())?.fight
    if (!awaitsInitiative(fight, encounter, characterId)) return "O personagem não espera iniciativa neste combate. Confira a ordem."
    const placed = await Tokens.find({ campaignId, sceneId, "live.kind": "character", "live.characterId": characterId })
        .select("live")
        .session(session)
        .lean()
    if (!placed.some(({ live }) => live && visible(live))) return "O personagem precisa de um token público nesta cena."
    const open = await CheckRequests.find({ campaignId, kind: "initiative", targets: { $elemMatch: { characterId, status: "pending" } } }).session(session)
    if (open.some((row) => row.encounter === encounter && row.targets.some((t) => t.status === "pending" && t.memberId === memberId)))
        return "A iniciativa deste personagem já foi solicitada."
    // O que sobrou era de outro responsável, que não pode mais responder.
    await closeAll(open, () => true, session)
}

type Open = Awaited<ReturnType<typeof CheckRequests.find>>[number]
/** Cancela os alvos vencidos e avisa a mesa depois da transação: quem não enxerga a ordem do combate não saberia por ela. */
async function closeAll(rows: Open[], stale: (target: RecordCheck["targets"][number], row: Open) => boolean, session: ClientSession) {
    const changes: CheckChange[] = []
    for (const row of rows) {
        const targets = row.targets.filter((t) => t.status === "pending" && stale(t, row))
        if (!targets.length) continue
        for (const t of targets) Object.assign(t, { status: "cancelled", closedAt: new Date() })
        row.revision++
        await row.save({ session })
        changes.push({ campaignId: row.campaignId, check: String(row._id), members: targets.map((t) => t.memberId) })
    }
    // A sessão termina logo após o commit. As salas releem o pedido, então o aviso de uma tentativa desfeita não altera nada.
    if (changes.length)
        session.once("ended", () => {
            for (const change of changes) shareTable({ campaignId: change.campaignId, kind: "check", change })
        })
}

/** Encerra os pedidos que a luta gravada deixou sem sentido: outro encontro, fora da ordem ou com valor informado. */
export async function closeInitiativeRequests(campaignId: string, fight: Fight, session: ClientSession) {
    const rows = await CheckRequests.find({ campaignId, kind: "initiative", "targets.status": "pending" }).session(session)
    await closeAll(rows, (t, row) => !awaitsInitiative(fight, row.encounter, t.characterId), session)
}

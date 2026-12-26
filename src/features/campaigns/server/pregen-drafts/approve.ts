import { withTimeout } from "@/features/ai/server/image-runtime"
import { CampaignModel } from "../../models"
import { pregenDrafts } from "../../models/pregen-drafts"
import { Pregens } from "../../models/pregens"
import type { PregenApprovalDto } from "../../pregens/dto"
import type { PregenApproval } from "../../pregens/schema"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { notifyPregens } from "../preparation"
import { countApproved, measurePreparation } from "../preparation-telemetry"
import { firstOutcome } from "../telemetry"
import { checkSheet, loadCheckCatalog } from "./check"
import { plainText } from "./context"
import { editedParts, masterOnlyPortraits, readPregenDrafts, textBlocks, type PregenRow } from "./queries"
import { auditPregenDrafts } from "./realtime"

/** Aprovar (DND-170) confere tudo de novo e já mostra aos jogadores. Cada personagem tem o próprio resultado: um não segura os outros. */

type Item = PregenApproval["items"][number]
type Refusal = PregenApprovalDto["refused"][number]
/** `own`: este pedido aprovou o personagem, agora ou em outro envio. */
type Outcome = { own: boolean } & ({ id: string; pregenId: string; edited: boolean; repeated: boolean } | { refused: Refusal })

const approveOne = (master: Master, operation: string, item: Item) =>
    ownerTransaction(master.campaignId, master.userId, async (_viewer, session): Promise<Outcome> => {
        const { campaignId, userId } = master
        // A mesma trava da escolha e do editor: quem chegou antes termina antes.
        await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        const draft = await pregenDrafts().findOne({ _id: item.id, campaignId }, { session })
        const doc = draft?.pregenId ? await Pregens.findOne({ _id: draft.pregenId, campaignId, active: true }).session(session).lean<PregenRow>() : null
        const name = plainText(doc?.sheet.name) || draft?.concept?.name || "Personagem"
        const own = draft?.approval?.operation === operation
        const refuse = (code: Refusal["code"], ...reasons: string[]): Outcome => ({ own, refused: { id: item.id, name, reasons, code } })
        if (!draft || draft.status === "discarded") return refuse("conflict", "Este personagem foi descartado.")
        if (!doc) return refuse("blocked", "A ficha não foi criada.")
        const pregenId = draft.pregenId!
        if (draft.status === "approved") return { own, id: item.id, pregenId, edited: false, repeated: true }
        if (draft.revision !== item.revision || doc.revision !== item.sheet) return refuse("conflict", "Mudou depois que você abriu esta tela. Confira de novo antes de aprovar.")
        const blocks = [...textBlocks(draft, doc), ...checkSheet(doc, await loadCheckCatalog([doc])).blocks]
        if (!doc.portraitKey && !item.withoutPortrait) blocks.push("Falta o retrato. Gere, envie ou escolha “Usar sem retrato”.")
        if (blocks.length) return refuse("blocked", ...blocks)
        if (!item.exposure && (await masterOnlyPortraits(campaignId, [doc])).size) return refuse("exposure", "O retrato está marcado como “Só mestre”. Confirme para mostrar aos jogadores.")
        await Pregens.updateOne({ _id: pregenId }, { $set: { available: true, updatedBy: userId }, $unset: { review: 1 }, $inc: { revision: 1 } }, { session })
        await pregenDrafts().updateOne({ _id: item.id }, { $set: { status: "approved", approval: { operation }, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
        await auditPregenDrafts(userId, pregenId, { campaignId, action: "aprovar", available: true, withoutPortrait: !doc.portraitKey }, session)
        return { own: true, id: item.id, pregenId, edited: editedParts(draft, doc).length > 0, repeated: false }
    })

/** Quanto a resposta e o aviso aos jogadores podem esperar pela telemetria. */
const COUNT_MS = 2_000
/**
 * Se o resultado deste pedido ainda não foi contado. O marcador decide entre envios simultâneos; o personagem guarda a resposta quando ele
 * expira. Os personagens já foram aprovados: sem confirmação no prazo, ou com falha, a medição é descartada e o pedido segue.
 */
async function firstApproval(campaignId: string, operation: string) {
    const mine = { campaignId, "approval.operation": operation }
    const confirm = async () => {
        if (!(await firstOutcome("pregen-approve", campaignId, operation))) return false
        if (await pregenDrafts().findOne({ ...mine, "approval.counted": true }, { projection: { _id: 1 }, maxTimeMS: COUNT_MS })) return false
        await pregenDrafts().updateMany(mine, { $set: { "approval.counted": true } }, { maxTimeMS: COUNT_MS })
        return true
    }
    return withTimeout(confirm, COUNT_MS).catch(() => false)
}

export async function approveDrafts(master: Master, { operation, items }: PregenApproval): Promise<PregenApprovalDto> {
    // Um pedido tem um resultado só, mesmo reenviado com parte dos personagens recusada.
    const first = () => firstApproval(master.campaignId, operation)
    const { outcomes } = await measurePreparation(
        "pregen.approve",
        async () => {
            const out: Outcome[] = []
            for (const item of new Map(items.map((item) => [item.id, item])).values()) out.push(await approveOne(master, operation, item))
            // Só personagens que outro pedido já tinha aprovado: contar inventaria outro sucesso.
            const counts = out.some((row) => row.own || "refused" in row) && (await first())
            return { outcomes: out, counts }
        },
        {
            skip: ({ counts }) => !counts,
            ignore: async () => !(await first()),
            result: ({ outcomes: out }) => (out.some((row) => row.own) ? "ok" : "refused"),
        },
    )
    const approved = outcomes.flatMap((row) => ("id" in row ? [row] : []))
    const fresh = approved.filter((row) => !row.repeated)
    if (fresh.length) {
        countApproved("pregens", fresh.map(({ edited }) => ({ edit: edited || undefined })))
        await notifyPregens(master.campaignId, master.userId, "all")
    }
    return { approved: approved.map((row) => row.id), refused: outcomes.flatMap((row) => ("refused" in row ? [row.refused] : [])), drafts: await readPregenDrafts(master) }
}

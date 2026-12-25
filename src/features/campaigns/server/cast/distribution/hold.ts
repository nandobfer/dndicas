import type { ClientSession } from "mongoose"
import { CampaignPlans } from "../../../models/plan"
import { sessionPreps } from "../../../models/session-prep"

/**
 * Transações que mudam ou conferem em que mapa cada ficha é usada (DND-157), ou que mapa está ligado a uma cena (DND-159), escrevem no plano da campanha: de duas ao mesmo tempo, uma recomeça e
 * relê o que a outra gravou. A edição do encontro precisa chamar isto porque o plano dele só nasce na primeira mudança, e o que não existe não disputa.
 */
export const holdPlan = (campaignId: string, session: ClientSession) => CampaignPlans.updateOne({ campaignId }, { $set: { updatedAt: new Date() } }, { session, timestamps: false })

/**
 * Para apagar um token que ninguém mais usa, ou aplicar uma revisão de paredes feita sobre o texto do roteiro (DND-162). Quem muda um trecho do
 * roteiro grava também o preparo da sessão; quem muda a ficha no elenco grava a campanha, que `writeTokens` já escreve. A primeira edição do
 * roteiro de uma sessão grava o plano (`beforeEdit`), e o primeiro plano, a campanha (`storePlan`).
 */
export async function holdDestinations(campaignId: string, session: ClientSession) {
    await holdPlan(campaignId, session)
    await sessionPreps().updateMany({ campaignId }, { $set: { heldAt: Date.now() } }, { session })
}

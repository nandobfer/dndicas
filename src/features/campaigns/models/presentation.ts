import mongoose from "mongoose"
import type { PresentationFailure } from "../presentation/constants"
import type { PresentationDraft } from "../presentation/schema"
import type { PublicPresentation } from "../presentation/types"

type Text = Pick<PresentationDraft, "synopsis" | "style">
/** Apresentação da aventura (DND-171), uma por campanha. O `_id` é o da campanha. Só `published` pode ser lido por quem não é o mestre. */
export type PresentationDoc = {
    _id: string
    createdBy: string
    /** Muda só quando o rascunho muda. */
    revision: number
    draft: PresentationDraft
    published: (PublicPresentation & { show: PresentationDraft["show"]; at: number }) | null
    suggestion: (Text & { round: number; at: number }) | null
    /** "Gerar outra" abre uma rodada nova; repetir o pedido na mesma aproveita a resposta que já foi paga nela. */
    round?: number
    /** Revisão que a IA substituiu ao preencher o rascunho: quem ainda digitava sobre ela não perde o que escreveu. */
    filled?: number
    /** `synopsis` e `style`: o rascunho de quando a geração começou. Se mudar, o resultado vira só sugestão. */
    job: (Text & { operation: string; round: number; /** Marcado antes de enviar. */ sent?: boolean; until: number }) | null
    /** Gerações já aceitas: repetir o pedido não paga outra chamada. */
    operations?: string[]
    failure: PresentationFailure | null
    updatedAt: number
}
export const presentations = () => mongoose.connection.collection<PresentationDoc>("campaign_presentations")
export const presentationIndexes = () => presentations().createIndex({ "job.until": 1 }, { sparse: true })

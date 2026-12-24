import mongoose from "mongoose"
import type { DescriptionFailure, PlaceRequest, PlaceSuggestion } from "../scene-prep/description"

/**
 * Descrição do lugar de uma cena do roteiro (DND-154). O `_id` é o da cena. Fica fora de `campaign_scene_preps` para que salvar
 * texto não mude a revisão nem a fila da preparação da imagem.
 */
export type SceneDescriptionDoc = {
    _id: string
    campaignId: string
    createdBy: string
    /** Muda só quando o pedido muda. */
    revision: number
    request: PlaceRequest
    /** `source`: marca do texto da cena usado, para avisar que ela mudou. */
    suggestion: (Omit<PlaceSuggestion, "size"> & { /** Ausente nas anteriores ao DND-156. */ size?: PlaceSuggestion["size"]; source: string; createdAt: number }) | null
    /** Revisão que a IA substituiu ao preencher o pedido: quem ainda digitava sobre ela não perde o que escreveu. */
    filled?: number
    job: {
        operation: string
        /** O pedido de quando a geração começou: se mudar, o resultado vira só sugestão. */
        description: string
        environment: PlaceRequest["environment"]
        /** Escala usada para escolher o tamanho: com outra, ele não é preenchido. Ausente nas gerações anteriores ao DND-156. */
        distance?: number
        unit?: PlaceRequest["unit"]
        /** Marcado antes de enviar. A chamada nunca é repetida sozinha. */
        sent?: boolean
        until: number
    } | null
    /** Todas as gerações aceitas nesta cena: repetir qualquer uma delas, mesmo antiga, não paga outra chamada. */
    operations?: string[]
    failure: DescriptionFailure | null
    createdAt: number
    updatedAt: number
}
export const sceneDescriptions = () => mongoose.connection.collection<SceneDescriptionDoc>("campaign_scene_descriptions")

export async function sceneDescriptionIndexes() {
    await Promise.all([sceneDescriptions().createIndex({ campaignId: 1 }), sceneDescriptions().createIndex({ "job.until": 1 }, { sparse: true })])
}

import { Schema, model, models, type Model, type Types } from "mongoose"
import type { AtlasLevel, JourneyKind, MarkShape } from "../atlas/constants"
import type { AtlasPoint, AtlasVisibility, JourneyStop, JourneyTrace } from "../atlas/schema"

/** Atlas da campanha (DND-140). O nome e o conteúdo de cada lugar são os da entrada do diário; aqui ficam só a geografia e os vínculos. */

/** Uma por campanha. Toda mudança na hierarquia a incrementa: duas movimentações simultâneas nunca fecham um círculo. */
export interface AtlasDoc {
    campaignId: string
    revision: number
    /** Quem via os lugares que saíram do atlas sem ser de todos, enquanto houver pontos ou paradas deles. Voltar ao atlas tira daqui. */
    withheld: { entryId: string; visibility: AtlasVisibility }[]
}
const atlas = new Schema<AtlasDoc>(
    { campaignId: { type: String, required: true, unique: true }, revision: { type: Number, default: 0 }, withheld: { type: Schema.Types.Mixed, default: () => [] } },
    { timestamps: true, collection: "campaign_atlases" },
)

interface Common {
    _id: Types.ObjectId
    campaignId: string
    visibility: AtlasVisibility
    revision: number
    createdBy: string
    updatedBy: string
    /** Repetir a criação devolve o que já existe. */
    operation: string
    /** A última edição, para não repetir a mesma quando a resposta se perde. */
    lastOperation?: string
    createdAt: Date
    updatedAt: Date
}
export interface AtlasNodeDoc extends Common {
    entryId: string
    parentId: string | null
    order: number
    level: AtlasLevel | null
    mapId: string | null
    /** A versão fica fixada: enviar outra imagem ao mapa não muda o atlas. */
    masterVersionId: string | null
    playerVersionId: string | null
    sceneIds: string[]
}
export interface AtlasMarkDoc extends Common {
    nodeId: string
    shape: MarkShape
    entryId: string | null
    label: string
    points: AtlasPoint[]
    color: string
}
export interface AtlasJourneyDoc extends Common {
    kind: JourneyKind
    name: string
    color: string
    stops: JourneyStop[]
    traces: JourneyTrace[]
    /** Sugestões que o mestre recusou. */
    dismissed: string[]
}

const common = {
    campaignId: { type: String, required: true },
    visibility: { type: Schema.Types.Mixed, required: true },
    revision: { type: Number, default: 1 },
    createdBy: { type: String, required: true },
    updatedBy: { type: String, required: true },
    operation: { type: String, required: true },
    lastOperation: { type: String },
}
const node = new Schema<AtlasNodeDoc>(
    {
        ...common,
        entryId: { type: String, required: true },
        parentId: { type: String, default: null },
        order: { type: Number, default: 0 },
        level: { type: String, default: null },
        mapId: { type: String, default: null },
        masterVersionId: { type: String, default: null },
        playerVersionId: { type: String, default: null },
        sceneIds: { type: [String], default: [] },
    },
    { timestamps: true, collection: "campaign_atlas_nodes" },
)
node.index({ campaignId: 1, entryId: 1 }, { unique: true })
node.index({ campaignId: 1, operation: 1 }, { unique: true })
const mark = new Schema<AtlasMarkDoc>(
    { ...common, nodeId: { type: String, required: true }, shape: { type: String, required: true }, entryId: { type: String, default: null }, label: { type: String, default: "" }, points: { type: Schema.Types.Mixed, required: true }, color: { type: String, required: true } },
    { timestamps: true, collection: "campaign_atlas_marks" },
)
mark.index({ campaignId: 1, nodeId: 1 })
mark.index({ campaignId: 1, operation: 1 }, { unique: true })
const journey = new Schema<AtlasJourneyDoc>(
    { ...common, kind: { type: String, required: true }, name: { type: String, required: true }, color: { type: String, required: true }, stops: { type: Schema.Types.Mixed, default: () => [] }, traces: { type: Schema.Types.Mixed, default: () => [] }, dismissed: { type: [String], default: [] } },
    { timestamps: true, collection: "campaign_atlas_journeys" },
)
journey.index({ campaignId: 1, operation: 1 }, { unique: true })

export const Atlases = (models.CampaignAtlas as Model<AtlasDoc>) || model<AtlasDoc>("CampaignAtlas", atlas)
export const AtlasNodes = (models.CampaignAtlasNode as Model<AtlasNodeDoc>) || model<AtlasNodeDoc>("CampaignAtlasNode", node)
export const AtlasMarks = (models.CampaignAtlasMark as Model<AtlasMarkDoc>) || model<AtlasMarkDoc>("CampaignAtlasMark", mark)
export const AtlasJourneys = (models.CampaignAtlasJourney as Model<AtlasJourneyDoc>) || model<AtlasJourneyDoc>("CampaignAtlasJourney", journey)

export const atlasIndexes = () => Promise.all([Atlases.createIndexes(), AtlasNodes.createIndexes(), AtlasMarks.createIndexes(), AtlasJourneys.createIndexes()])

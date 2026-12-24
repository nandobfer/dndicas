import { Schema, model, models, type Model, type InferSchemaType } from "mongoose"
import type { SceneInput } from "../scenes/schema"
import type { Grid } from "../maps/schema"

type Draft = SceneInput & { campaignId: string; revision: number; drawingRevision?:number; tokenRevision?:number; grid: Grid; createdBy: string; updatedBy: string }
const draft = new Schema<Draft>(
    {
        campaignId: String,
        name: String,
        mapId: String,
        mapVersionId: String,
        grid: Schema.Types.Mixed,
        revision: Number,
        tokenRevision:Number,
        drawingRevision:Number,
        createdBy: String,
        updatedBy: String,
    },
    { timestamps: true, collection: "campaign_scenes" },
)
draft.index({ campaignId: 1, updatedAt: -1 })
const operation = new Schema(
    {
        campaignId: { type: String, required: true },
        operation: { type: String, required: true },
        command: { type: String, required: true },
        sceneId: { type: String, required: true },
        revision: { type: Number, required: true },
        version: { type: Number, required: true },
    },
    { timestamps: true, collection: "campaign_scene_operations" },
)
operation.index({ campaignId: 1, operation: 1 }, { unique: true })
export const Scenes = (models.CampaignScene as Model<Draft>) || model("CampaignScene", draft)
export const SceneOperations = (models.SceneOperation as Model<InferSchemaType<typeof operation>>) || model("SceneOperation", operation)

const published = {
    sceneId: { type: String, required: true },
    sceneRevision: Number,
    name: String,
    mapId: { type: String, required: true },
    mapVersionId: { type: String, required: true },
    grid: Schema.Types.Mixed,
    imageRevision: Number,
} as const
export const tableSchema = new Schema(
    {
        version: { type: Number, required: true },
        /** Avança a cada troca da cena inicial, inclusive entre andares, que não mudam `version` (DND-159). */
        selection: Number,
        publishedAt: Date,
        publishedBy: String,
        activeScene: {
            type: new Schema(published, { _id: false }),
            default: null,
        },
        /** Lugar com dois ou mais andares: todos ficam publicados juntos e `activeScene` é o inicial. */
        placeId: String,
        unit: { type: String, enum: ["m", "ft"] },
        floors: {
            type: [new Schema({ ...published, label: String, elevation: Number, skipped: Number }, { _id: false })],
            default: undefined,
        },
    },
    { _id: false },
)

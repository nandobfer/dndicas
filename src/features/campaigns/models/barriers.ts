import { Schema, model, models, type Model } from "mongoose"
import type { Graph } from "../barriers/schema"
export type BarrierRow = {
    campaignId: string
    sceneId: string
    live: Graph
    stamp: string
    draft?: Graph
    base?: Graph
    baseMap?: import("./table-operations").SceneMap
    draftStamp?: string
}
const schema = new Schema<BarrierRow>(
    {
        campaignId: String,
        sceneId: String,
        live: Schema.Types.Mixed,
        base: Schema.Types.Mixed,
        baseMap: Schema.Types.Mixed,
        draft: Schema.Types.Mixed,
        stamp: String,
        draftStamp: String,
    },
    { collection: "campaign_scene_barriers" },
)
schema.index({ campaignId: 1, sceneId: 1 }, { unique: true })
export const Barriers = (models.SceneBarriers as Model<BarrierRow>) || model("SceneBarriers", schema)

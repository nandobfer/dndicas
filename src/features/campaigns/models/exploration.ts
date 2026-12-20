import { Schema, model, models, type Model } from "mongoose"
type Memory = {
    campaignId: string
    sceneId: string
    assetId: string
    memberId: string
    generation: number
    revision: number
    hiddenAt?: number
    updatedAt: Date
}
const memory = new Schema<Memory>(
    {
        campaignId: String,
        sceneId: String,
        assetId: String,
        memberId: String,
        generation: Number,
        revision: Number,
        hiddenAt: Number,
        updatedAt: Date,
    },
    { collection: "campaign_scene_explorations" },
)
// 'shared' é reservado ao grupo; ids de participantes são ObjectIds.
memory.index({ campaignId: 1, sceneId: 1, assetId: 1, memberId: 1 }, { unique: true })
export const Memories = (models.SceneExploration as Model<Memory>) || model("SceneExploration", memory)
type Part = { explorationId: string; generation: number; x: number; y: number; automatic?: Buffer; manual?: Buffer; revision: number }
const part = new Schema<Part>(
    { explorationId: String, generation: Number, x: Number, y: Number, automatic: Buffer, manual: Buffer, revision: Number },
    { collection: "campaign_scene_exploration_tiles" },
)
part.index({ explorationId: 1, generation: 1, x: 1, y: 1 }, { unique: true })
export const Parts = (models.SceneExplorationTile as Model<Part>) || model("SceneExplorationTile", part)

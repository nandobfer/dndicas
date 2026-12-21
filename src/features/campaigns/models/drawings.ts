import { Schema, model, models, type Model } from "mongoose"
import type { Shape } from "../drawings/schema"
type Scope = { campaignId: string; sceneId: string }
type Row = Scope & { author: string; authorName?: string; revision: number; shape: Shape }
type Op = Scope & { operation: string; signature: string; revision: number; actor:string;realUserId?:string;version:number;accessVersion:number }
const scope = { campaignId: String, sceneId: String }
const row = new Schema<Row>(
    { ...scope, author: String, authorName: String, revision: Number, shape: Schema.Types.Mixed },
    { timestamps: true, collection: "campaign_scene_drawings" },
)
row.index({ ...{ campaignId: 1, sceneId: 1 }, _id: 1 })
const op = new Schema<Op>(
    { ...scope, operation: String, signature: String, revision: Number,actor:String,realUserId:String,version:Number,accessVersion:Number },
    { timestamps: true, collection: "campaign_drawing_operations" },
)
op.index({ campaignId: 1, operation: 1 }, { unique: true })
op.index({ campaignId: 1, sceneId: 1 })
export const Drawings = (models.SceneDrawing as Model<Row>) || model("SceneDrawing", row)
export const DrawingOps = (models.DrawingOperation as Model<Op>) || model("DrawingOperation", op)

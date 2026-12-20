import { Schema, model, models, type Model } from "mongoose"
import type { Change } from "./tokens"
import type { Graph } from "../barriers/schema"
import type { Point } from "../maps/geometry"
import type { Drawing } from "../drawings/schema"
import type { Ref } from "../table/editor/schema"
export type DrawingChange = { id: string; before: Drawing | null; after: Drawing | null }
export type Scope = { campaignId: string; sceneId: string; version: number; actor: string; memberId: string; realUserId?: string }
type Op = Scope & {
    operation: string
    signature: string
    sequence: number
    accessVersion: number
    state: string
    kind: string
    revision: number
    created: Ref[]
    drawingFields?: string[]
    tokenFields?: string[]
}
const keys = { campaignId: String, sceneId: String, version: Number, operation: String }
const ops = new Schema<Op>(
    {
        ...keys,
        actor: String,
        memberId: String,
        realUserId: String,
        signature: String,
        sequence: Number,
        accessVersion: Number,
        state: String,
        kind: String,
        revision: Number,
        created: [Schema.Types.Mixed],
        drawingFields: { type: [String], default: undefined },
        tokenFields: { type: [String], default: undefined },
    },
    { collection: "campaign_table_operations" },
)
ops.index({ campaignId: 1, operation: 1 }, { unique: true })
ops.index(
    { campaignId: 1, sceneId: 1, version: 1, tokenFields: 1, sequence: 1 },
    { partialFilterExpression: { tokenFields: { $exists: true } } },
)
ops.index(
    { campaignId: 1, sceneId: 1, version: 1, drawingFields: 1, sequence: 1 },
    { partialFilterExpression: { drawingFields: { $exists: true } } },
)
ops.index({ campaignId: 1, sceneId: 1, version: 1, actor: 1, memberId: 1, state: 1, sequence: -1 })
export type SceneMap = { mapId: string; mapVersionId: string; grid: import("../maps/schema").Grid }
export type BarrierChange = { before: Graph; after: Graph; maps?: { before: SceneMap; after: SceneMap } }
type Delta = Pick<Op, "campaignId" | "sceneId" | "version" | "operation"> & {
    token?: Change
    drawing?: DrawingChange
    barrier?: BarrierChange
    path?: Point[]
}
const changes = new Schema<Delta>(
    { ...keys, token: Schema.Types.Mixed, drawing: Schema.Types.Mixed, barrier: Schema.Types.Mixed, path: Schema.Types.Mixed },
    { collection: "campaign_table_operation_changes" },
)
changes.index({ campaignId: 1, operation: 1 })
export const TableOps = (models.TableOp as Model<Op>) || model("TableOp", ops)
export const Changes = (models.TableChange as Model<Delta>) || model("TableChange", changes)

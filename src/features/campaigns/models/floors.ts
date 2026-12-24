import { Schema, model, models, type InferSchemaType, type Model } from "mongoose"
import type { Token } from "../tokens/schema"
import { DIRECTIONS, MODES, PASSAGE_KINDS } from "../floors/schema"

/** Lugar: cenas da campanha agrupadas em andares, na ordem de baixo para cima. */
const place = new Schema(
    {
        campaignId: { type: String, required: true },
        name: { type: String, required: true },
        unit: { type: String, enum: ["m", "ft"] as const, required: true },
        floors: [
            {
                _id: false,
                sceneId: { type: String, required: true },
                name: { type: String, required: true },
                elevation: { type: Number, required: true },
            },
        ],
        revision: { type: Number, required: true },
        operation: { type: String, required: true },
        updatedBy: String,
    },
    { timestamps: true, collection: "campaign_places" },
)
// Uma cena fica em um lugar só.
place.index({ campaignId: 1, "floors.sceneId": 1 }, { unique: true })
place.index({ campaignId: 1, operation: 1 }, { unique: true })

const end = { sceneId: { type: String, required: true }, x: { type: Number, required: true }, y: { type: Number, required: true } }
const passage = new Schema(
    {
        campaignId: { type: String, required: true },
        placeId: { type: String, required: true },
        kind: { type: String, enum: PASSAGE_KINDS, required: true },
        name: { type: String, required: true },
        mode: { type: String, enum: MODES, required: true },
        direction: { type: String, enum: DIRECTIONS, required: true },
        locked: { type: Boolean, required: true },
        secret: { type: Boolean, required: true },
        a: end,
        b: end,
        revision: { type: Number, required: true },
        operation: { type: String, required: true },
        updatedBy: String,
    },
    { timestamps: true, collection: "campaign_passages" },
)
passage.index({ campaignId: 1, placeId: 1 })
passage.index({ campaignId: 1, operation: 1 }, { unique: true })
passage.index({ campaignId: 1, "a.sceneId": 1 })
passage.index({ campaignId: 1, "b.sceneId": 1 })

/** Andar em que cada participante está. Fica fora do vínculo para não depender da escrita dele. */
const seat = new Schema(
    {
        campaignId: { type: String, required: true },
        memberId: { type: String, required: true },
        sceneId: { type: String, required: true },
    },
    { timestamps: true, collection: "campaign_floor_seats" },
)
seat.index({ campaignId: 1, memberId: 1 }, { unique: true })

type Moved = { id: string; name: string; before: Token }
/** Pedido ou troca de andar já feita. Serve à repetição segura, à aprovação e ao "Trazer de volta". */
export type TransitionRow = {
    campaignId: string
    operation: string
    signature: string
    status: "pending" | "done" | "refused" | "cancelled" | "returned"
    version: number
    passageId?: string
    /** Nome da passagem na hora do pedido. */
    passage?: string
    from: string
    to: string
    tokens: { id: string; name: string }[]
    moved: Moved[]
    /** Contador do andar de onde os tokens saíram, na troca e na volta: diz depois de que mudanças cada uma aconteceu. Ausente nas antigas. */
    departure?: number
    returnDeparture?: number
    memberId: string
    actor: string
    realUserId?: string
    closedBy?: string
    createdAt: Date
    closedAt?: Date
}
const transition = new Schema<TransitionRow>(
    {
        campaignId: { type: String, required: true },
        operation: { type: String, required: true },
        signature: { type: String, required: true },
        status: { type: String, enum: ["pending", "done", "refused", "cancelled", "returned"], required: true },
        version: { type: Number, required: true },
        passageId: String,
        passage: String,
        from: { type: String, required: true },
        to: { type: String, required: true },
        tokens: [{ _id: false, id: String, name: String }],
        moved: [Schema.Types.Mixed],
        departure: Number,
        returnDeparture: Number,
        memberId: { type: String, required: true },
        actor: { type: String, required: true },
        realUserId: String,
        closedBy: String,
        createdAt: { type: Date, required: true },
        closedAt: Date,
    },
    { collection: "campaign_floor_transitions" },
)
transition.index({ campaignId: 1, operation: 1 }, { unique: true })
transition.index({ campaignId: 1, status: 1, createdAt: -1 })
// Um pedido em aberto por jogador em cada publicação, mesmo com duas abas pedindo ao mesmo tempo.
transition.index({ campaignId: 1, memberId: 1, version: 1 }, { unique: true, partialFilterExpression: { status: "pending" } })

export type PlaceRow = InferSchemaType<typeof place>
type End = { sceneId: string; x: number; y: number }
export type PassageRow = Omit<InferSchemaType<typeof passage>, "a" | "b"> & { a: End; b: End }
export const Places = (models.CampaignPlace as Model<PlaceRow>) || model("CampaignPlace", place)
export const Passages = (models.CampaignPassage as Model<PassageRow>) || model("CampaignPassage", passage)
export const FloorSeats = (models.CampaignFloorSeat as Model<InferSchemaType<typeof seat>>) || model("CampaignFloorSeat", seat)
export const Transitions = (models.CampaignFloorTransition as Model<TransitionRow>) || model("CampaignFloorTransition", transition)

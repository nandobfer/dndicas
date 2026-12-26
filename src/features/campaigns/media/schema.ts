import { z } from "zod"
import { campaignRatios } from "@/lib/ai/providers"
import { framing } from "../tokens/schema"
import type { Exposure } from "../scene-prep/constants"
import type { ImageCause } from "./failures"
export const id = z.string().regex(/^[a-f0-9]{24}$/)
export const title = z.string().trim().min(1).max(120)
export const selection = z.strictObject({ assetId: id, framing })
export const requestImage = z.strictObject({
    kind: z.enum(["characters", "pregens", "npcs", "token"]),
    target: id.optional(),
    description: z.string().trim().min(1).max(4000),
    references: z.array(z.union([id, z.literal("current")])).max(6),
    ratio: z.enum(campaignRatios),
})
/** Ilustração de um destaque da sessão (DND-103): só o servidor cria; a rota da biblioteca aceita apenas `requestImage`. */
export const requestScene = z.strictObject({
    kind: z.literal("scene"),
    description: z.string().trim().min(1).max(4000),
    references: z.array(z.string().regex(/^((character|npc):)?[a-f0-9]{24}$/)).max(6),
    ratio: z.enum(campaignRatios),
})
export const storedImageRequest = z.union([requestImage, requestScene])
export type SceneRequest = z.infer<typeof requestScene>
export const grant = z.strictObject({ title, recipients: z.union([z.literal("all"), z.array(id).min(1).max(500)]) })
export type Selection = z.infer<typeof selection>
export type ImageRequest = z.infer<typeof requestImage>
export type Presentation = { type: "media-present"; shareId: string; presentationId: string; revision: number }
/** Um documento do diário aberto na tela de quem pode lê-lo (DND-138). */
export type DocumentPresentation = { type: "document-present"; entryId: string; presentationId: string }
export type Material = {
    id: string
    name: string
    mime: string
    size: number
    ratio?: number
    origin: string
    revision: number
    inUse?: boolean
    shareId?: string
    recipients?: string[]
    presentationId?: string
    portrait?: boolean
    /** Só para o mestre. Ausente: ninguém conferiu se pode ir aos jogadores (DND-136). */
    exposure?: Exposure
    createdAt: string
}
export type Job = { id: string; status: string; assetId?: string; counts: boolean; /** Só na falha. */ cause?: ImageCause; createdAt: string }
export type Availability = { available: boolean; references: boolean; ratios: ImageRequest["ratio"][]; /** Só para o mestre. */ model?: string }

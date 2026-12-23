import { z } from "zod"
import type { Exposure } from "../scene-prep/constants"
export const maxBytes = 32 * 1024 * 1024
/** Limites do mapa em vídeo. */
export const VIDEO_LIMITS = { bytes: 100 * 1024 * 1024, side: 4096, fps: 60, ms: 5 * 60_000 } as const
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const
export type VideoType = (typeof VIDEO_TYPES)[number]
export const VIDEO_HINT = "MP4 (H.264) ou WebM (VP8/VP9) de até 100 MB, 4.096 px por lado, 60 quadros por segundo e 5 minutos."
export const videoReservation = z.strictObject({
    size: z.int().min(1).max(VIDEO_LIMITS.bytes),
    type: z.enum(VIDEO_TYPES),
})
/** Mapa em vídeo. `image` continua sendo a imagem estática, no instante escolhido pelo mestre. */
export type MapVideo = { url: string; type: VideoType; durationMs: number; size: number }
export type VideoReservation = { id: string; url: string; headers: Record<string, string> }
export const gridSchema = z.strictObject({
    enabled: z.boolean(),
    size: z.number().min(0.01).max(100000),
    x: z.number().min(-1e7).max(1e7),
    y: z.number().min(-1e7).max(1e7),
    rotation: z.number().min(-360).max(360),
    color: z.string().regex(/^#[a-f\d]{6}$/i),
    opacity: z.number().min(0).max(1),
    unit: z.enum(["m", "ft"]),
    distance: z.number().positive().max(1e6),
    diagonal: z.enum(["simple", "alternating", "euclidean"]),
    snap: z.boolean(),
})
export type Grid = z.infer<typeof gridSchema>
export const initialGrid: Grid = {
    enabled: true,
    size: 70,
    x: 0,
    y: 0,
    rotation: 0,
    color: "#ffffff",
    opacity: 0.35,
    unit: "m",
    distance: 1.5,
    diagonal: "simple",
    snap: true,
}
export type Dimensions = { width: number; height: number }
export type MapItem = Dimensions & {
    id: string
    name: string
    revision: number
    versionId: string
    version: number
    image: string
    thumbnail: string
    video?: MapVideo
    grid: Grid
    calibrated: boolean
    /** Nulo: ninguém conferiu se a imagem pode ir aos jogadores (DND-136). */
    exposure?: Exposure | null
    updatedAt: string
    status: "active" | "archived"
}

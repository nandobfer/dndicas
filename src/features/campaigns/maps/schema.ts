import { z } from "zod"
export const maxBytes = 32 * 1024 * 1024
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
    grid: Grid
    calibrated: boolean
    updatedAt: string
    status: "active" | "archived"
}

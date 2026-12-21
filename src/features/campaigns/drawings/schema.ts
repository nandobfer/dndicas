import { z } from "zod"
import { options } from "../tools/measure-options"
const coord = z.number().min(-100000).max(100000)
export const point = z.strictObject({ x: coord, y: coord })
export const shapes = {
    pen: "Livre",
    line: "Linha",
    arrow: "Seta",
    rect: "Retângulo",
    square: "Quadrado",
    circle: "Círculo",
    ellipse: "Elipse",
    polygon: "Polígono",
    text: "Texto",
    note: "Anotação",
    measure: "Medição",
}
export const defaults = {
    color: "#ffffff",
    stroke: 4,
    opacity: 1,
    fill: false,
    font: 24,
    rotation: 0,
}
export const shape = z
    .strictObject({
        kind: z.enum(Object.keys(shapes) as (keyof typeof shapes)[]),
        points: z.array(point).min(1).max(1024),
        options: options.optional(),
        text: z.string().max(2000),
        color: z.string().regex(/^#[a-f\d]{6}$/i),
        stroke: z.number().min(1).max(40),
        opacity: z.number().min(0.1).max(1),
        fill: z.boolean(),
        font: z.number().min(8).max(128),
        rotation: z.number().min(-360).max(360),
    })
    .refine(({ kind, points: p, text, options }) => {
        if (kind === "measure")
            return (
                !!options &&
                !text &&
                p.length >= 2 &&
                p.length <= (options.mode === "path" ? 128 : 2) &&
                p.some((q) => q.x !== p[0].x || q.y !== p[0].y)
            )
        if (options) return false
        if (kind === "text" || kind === "note") return p.length === 1 && !!text.trim()
        return (
            !text &&
            (kind === "polygon" ? p.length >= 3 : kind === "pen" ? p.length >= 2 : p.length === 2) &&
            p.some((q) => q.x !== p[0].x || q.y !== p[0].y)
        )
    })
const target = {
    id: z.string().regex(/^[a-f\d]{24}$/),
    revision: z.int().positive(),
}
export const command = z.discriminatedUnion("action", [
    z.strictObject({
        action: z.literal("create"),
        shape,
        /** Token selecionado por quem desenha. Só indica a autoria; o nome sai do servidor. */
        as: z
            .string()
            .regex(/^[a-f\d]{24}$/)
            .optional(),
    }),
    z.strictObject({ action: z.literal("edit"), ...target, shape }),
    z.strictObject({ action: z.literal("delete"), ...target }),
    z.strictObject({
        action: z.literal("clear"),
        all: z.boolean(),
        revision: z.int().nonnegative(),
    }),
])
export type Shape = z.infer<typeof shape>
export type Drawing = {
    id: string
    author: string
    /** Nome exibido do autor, congelado na criação (personagem, token ou `mestre`). */
    authorName?: string
    revision: number
    shape: Shape
}
export type Board = { version: number; revision: number; items: Drawing[] }
export type Command = z.infer<typeof command>

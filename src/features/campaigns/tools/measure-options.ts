import { z } from "zod"

export const modes = {
    ruler: "Régua",
    path: "Trajetória",
    cone: "Cone",
    radius: "Raio",
    beam: "Linha",
    area: "Quadrado",
}
export const options = z.strictObject({
    mode: z.enum(Object.keys(modes) as (keyof typeof modes)[]),
    angle: z.number().min(1).max(360),
    range: z.number().min(0).max(1e6),
    width: z.number().positive().max(1e6),
    snap: z.boolean(),
})

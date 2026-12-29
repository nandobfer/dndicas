import { z } from "zod"
import { useEffect, useState } from "react"

const panel = z.object({
    /** Canto superior esquerdo, em px da área livre da mesa. Só vale no eixo sem encaixe. */
    x: z.number(),
    y: z.number(),
    dockX: z.enum(["left", "right"]).optional(),
    dockY: z.enum(["top", "bottom"]).optional(),
    orientation: z.enum(["vertical", "horizontal"]),
    /** Largura de cada vídeo. Sem ela, o painel escolhe a que couber. */
    tile: z.number().positive().optional(),
    collapsed: z.boolean(),
})
export type Panel = z.infer<typeof panel>
const right: Panel = { x: 0, y: 0, dockX: "right", dockY: "top", orientation: "vertical", collapsed: false }
// Cada campo tem o próprio padrão: um valor inválido ou de outra versão não leva os volumes junto. As posições separadas de cada vídeo,
// de antes do painel, são descartadas.
const schema = z.object({
    volume: z.record(z.string(), z.number().min(0).max(100)).catch({}),
    order: z.array(z.string()).catch([]),
    small: z.record(z.string(), z.boolean()).catch({}),
    hidden: z.boolean().catch(false),
    panel: panel.catch(right),
})
export type Preferences = z.infer<typeof schema>
export const defaults: Preferences = { volume: {}, order: [], small: {}, hidden: false, panel: right }
/** Vídeos de volta ao padrão, à vista. Os volumes ficam. */
export const resetLayout = (prefs: Preferences): Preferences => ({ ...defaults, volume: prefs.volume })

export function usePreferences(key: string) {
    const [prefs, set] = useState(() => {
        try {
            return schema.parse(JSON.parse(localStorage.getItem(key) ?? ""))
        } catch {
            return defaults
        }
    })
    useEffect(() => {
        try {
            localStorage.setItem(key, JSON.stringify(prefs))
        } catch {
            /* Navegação privada */
        }
    }, [key, prefs])
    return { prefs, set }
}

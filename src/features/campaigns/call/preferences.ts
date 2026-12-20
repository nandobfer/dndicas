import { z } from "zod"
import { useEffect, useState } from "react"
const schema = z.object({
    volume: z.record(z.string(), z.number().min(0).max(100)),
    positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
    order: z.array(z.string()),
    small: z.record(z.string(), z.boolean()),
    hidden: z.boolean(),
})
export type Preferences = z.infer<typeof schema>
export const defaults: Preferences = { volume: {}, positions: {}, order: [], small: {}, hidden: false }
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

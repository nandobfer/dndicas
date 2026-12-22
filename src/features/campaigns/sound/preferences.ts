import { z } from "zod"
import { kinds, type Kind } from "./schema"

const level = z.number().min(0).max(100)
const schema = z.object({
    level: z.object({ musica: level, ambiente: level, efeito: level }),
    muted: z.object({ musica: z.boolean(), ambiente: z.boolean(), efeito: z.boolean() }),
    /** Abaixar o som da mesa, só neste aparelho, enquanto alguém fala na chamada. */
    duck: z.boolean(),
})
export type Personal = z.infer<typeof schema>
export const personalDefaults: Personal = {
    level: { musica: 100, ambiente: 100, efeito: 100 },
    muted: { musica: false, ambiente: false, efeito: false },
    duck: true,
}
export const personalKey = (campaignId: string, memberId: string) => `sound:${campaignId}:${memberId}`
export function readPersonal(key: string): Personal {
    try {
        return schema.parse(JSON.parse(localStorage.getItem(key) ?? ""))
    } catch {
        return personalDefaults
    }
}
export function savePersonal(key: string, value: Personal) {
    try {
        localStorage.setItem(key, JSON.stringify(value))
    } catch {
        /* Navegação privada: vale até recarregar. */
    }
}
export const personalGain = (p: Personal, kind: Kind) => (p.muted[kind] ? 0 : p.level[kind] / 100)
export const personalSummary = (p: Personal) => kinds.map((kind) => (p.muted[kind] ? "mudo" : `${p.level[kind]}%`)).join(" · ")

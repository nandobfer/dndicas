import { z } from "zod"
import { PLAN_LIMITS } from "../plan/constants"
import { TIMING } from "./constants"

const uuid = z.uuid()
const unique = (ids: readonly string[]) => new Set(ids).size === ids.length

/** O que o mestre revisou. `without`: execuções que ele desmarcou, para o servidor refazer a mesma conta. `dismissed`: sugestões que ele desmarcou. */
export const timingApplySchema = z.strictObject({
    without: z.array(z.string().max(64)).max(1000),
    scenes: z
        .array(
            z.strictObject({
                id: uuid,
                minutes: z.number({ error: "Diga quantos minutos a cena dura." }).int("Use minutos inteiros.").min(1, "Use pelo menos 1 minuto.").max(PLAN_LIMITS.minutes, `Use até ${PLAN_LIMITS.minutes} minutos.`),
                /** A estimativa sugerida que a tela mostrou: se a base dela mudou, nada é gravado. */
                suggested: z.number().int().min(1),
                /** Revisão do trecho que a tela viu; nulo, a cena não tinha duração. */
                revision: z.number().int().min(0).nullable(),
            }),
        )
        .min(1, "Escolha ao menos uma cena.")
        .max(TIMING.scenes, `Aplique a até ${TIMING.scenes} cenas por vez.`)
        .refine((scenes) => unique(scenes.map((scene) => scene.id)), "Há cenas repetidas."),
    dismissed: z.array(uuid).max(1000),
})
export type TimingApplyInput = z.infer<typeof timingApplySchema>

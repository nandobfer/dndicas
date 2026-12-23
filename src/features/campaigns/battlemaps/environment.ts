import { z } from "zod"

/** Onde a cena acontece (DND-154). Decide a geometria da planta e a referência da arte. */
export const ENVIRONMENTS = ["outdoor", "indoor", "mixed", "underground"] as const
export const environment = z.enum(ENVIRONMENTS)
export type Environment = z.infer<typeof environment>
export const ENVIRONMENT_LABELS: Record<Environment, string> = {
    outdoor: "Exterior",
    indoor: "Interior",
    mixed: "Misto",
    underground: "Subterrâneo",
}
export const ENVIRONMENT_HINTS: Record<Environment, string> = {
    outdoor: "Terreno aberto, com caminhos e obstáculos. Sem salas nem paredes de contorno.",
    indoor: "Salas, corredores, paredes e portas.",
    mixed: "Terreno aberto e construções em que se pode entrar.",
    underground: "Porões, cavernas e túneis, com paredes e passagens.",
}
/** Rascunhos anteriores não têm ambiente: seguem as regras de interior. */
export const DEFAULT_ENVIRONMENT: Environment = "indoor"
/** Terreno contínuo até a borda do mapa. */
export const isOpen = (value: Environment | undefined) => value === "outdoor" || value === "mixed"
/** A planta foi feita para o ambiente confirmado? A antiga, sem ambiente, serve a qualquer um fechado. */
export const sameEnvironment = (plan: Environment | undefined, chosen: Environment | undefined) => (plan ? plan === (chosen ?? DEFAULT_ENVIRONMENT) : !isOpen(chosen))

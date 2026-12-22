import type { CalcPart, CalcPartColor } from "@/features/character-sheets/utils/dnd-calculations"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import { abilities } from "../combat/rolls"
import type { Visibility } from "../dice/schema"
import type { Part } from "./schema"

const colors: Record<string, CalcPartColor> = {
    ...Object.fromEntries(Object.entries(abilities).map(([key, name]) => [name, key as CalcPartColor])),
    "Prof.": "prof",
    "Exp.": "prof",
    Manual: "manual",
}
/** As parcelas gravadas não têm cor: ela volta pelo nome que a ficha usa. As do mestre saem como bônus ou, se negativas, como penalidade. */
export const checkParts = (parts: readonly Part[]): CalcPart[] =>
    parts.map(({ label, value }) => ({ label, value: signedNumber(value), color: colors[label] ?? (value < 0 ? "constitution" : "bonus") }))

/** Quem vê o resultado, dito ao jogador que vai rolar. */
export const audience: Record<Visibility, string> = {
    public: "A mesa inteira verá o resultado.",
    private: "Só você e o mestre verão o resultado.",
    secret: "Só o mestre verá o resultado.",
}
export const modeLabels = { normal: "Normal", advantage: "Vantagem", disadvantage: "Desvantagem" }

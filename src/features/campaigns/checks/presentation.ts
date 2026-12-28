import type { CalcPart, CalcPartColor } from "@/features/character-sheets/utils/dnd-calculations"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { signedNumber } from "@/features/dice-roller/dice-breakdown"
import { abilities } from "../combat/rolls"
import type { Visibility } from "../dice/schema"
import { checkTitle, type CheckTargetView, type CheckView, type Part } from "./schema"

const colors: Record<string, CalcPartColor> = {
    ...Object.fromEntries(Object.entries(abilities).map(([key, name]) => [name, key as CalcPartColor])),
    "Prof.": "prof",
    "Exp.": "prof",
    Manual: "manual",
}
/** As parcelas gravadas não têm cor: ela volta pelo nome que a ficha usa. As do mestre saem como bônus ou, se negativas, como penalidade. */
export const checkParts = (parts: readonly Part[]): CalcPart[] =>
    parts.map(({ label, value }) => ({ label, value: signedNumber(value), color: colors[label] ?? (value < 0 ? "constitution" : "bonus") }))

/** Título do pedido para quem vai rolar. */
export const requestTitle = (check: Pick<CheckView, "kind" | "choice">) => (check.kind === "skill" ? `Teste de ${check.choice}` : checkTitle(check))
/** Atributo do teste, só quando o título ainda não o diz. */
export function requestAbility({ kind, choice }: Pick<CheckView, "kind" | "choice">) {
    if (kind === "initiative") return abilities.dexterity
    return kind === "skill" ? abilities[SKILL_ATTRIBUTE_MAP[choice as keyof typeof SKILL_ATTRIBUTE_MAP]] : undefined
}
/** "1d20 + 5". Sem as parcelas da ficha o total é desconhecido, e só o dado aparece. */
export function requestFormula({ parts }: Pick<CheckTargetView, "parts">) {
    const total = parts?.reduce((sum, { value }) => sum + value, 0)
    return total ? `1d20 ${total < 0 ? "−" : "+"} ${Math.abs(total)}` : "1d20"
}

/** Quem vê o resultado, dito ao jogador que vai rolar. */
export const audience: Record<Visibility, string> = {
    public: "A mesa inteira verá o resultado.",
    private: "Só você e o mestre verão o resultado.",
    secret: "Só o mestre verá o resultado.",
}
export const modeLabels = { normal: "Normal", advantage: "Vantagem", disadvantage: "Desvantagem" }

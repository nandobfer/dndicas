import { resolveDiceAppearance } from "@/features/dice-roller/visual/dice-appearance"
/** Preserva a cor cadastrada e escolhe o fundo de maior contraste pela luminância relativa. */
export function authorStyle(color: string) {
    return { color, backgroundColor: resolveDiceAppearance(color).foreground }
}

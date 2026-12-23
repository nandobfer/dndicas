/** Lado do token, em células, pelo tamanho da criatura. O mestre pode mudar cada um. Módulo puro. */
const SIDES: Record<string, number> = { F: 0.5, D: 0.5, T: 0.5, S: 1, M: 1, L: 2, H: 3, G: 4, C: 5, V: 1 }
export const TOKEN_SIDE = { min: 0.5, max: 10, step: 0.5 } as const
export const tokenSide = (size: unknown): number => (typeof size === "string" ? SIDES[size] : undefined) ?? 1

/** Igualdade estrutural de dados JSON. Serve à tela e ao servidor: `node:util` não existe no navegador. */
export function equal(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true
    if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false
    const left = Object.entries(a),
        right = b as Record<string, unknown>
    return left.length === Object.keys(b).length && left.every(([key, value]) => Object.hasOwn(right, key) && equal(value, right[key]))
}

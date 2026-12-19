/** Preserva a cor cadastrada e escolhe o fundo de maior contraste pela luminância relativa. */
export function authorStyle(color: string) {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const value = parseInt(color.slice(i, i + 2), 16) / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return { color, backgroundColor: 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000" : "#fff" }
}

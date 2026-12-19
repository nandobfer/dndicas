import type { DiceBoxDie } from "../dice-box-static-standby"

/** Grupos independentes não colidem no Cannon. Procura a vaga mais próxima
 * no repouso sem reposicionar nenhum dos dados já publicados. */
export function placeSettled(die: DiceBoxDie, settled: Set<DiceBoxDie>, world: { x: number; y: number }, reserveBottom = 0): boolean {
    const body = die.body
    const position = body?.position
    const x = position?.x
    const y = position?.y
    const radius = body?.boundingRadius
    if (!position || x === undefined || y === undefined || !radius) return false
    const limitX = Math.max(0, world.x * 0.94 - radius)
    const limitY = Math.max(0, world.y * 0.94 - radius)
    // A superfície já desconta barras laterais, resultados e seletor. A faixa
    // inferior adicional dá espaço para uma nova composição durante o repouso.
    const floor = Math.min(0, -limitY + 2 * world.y * reserveBottom)
    const fits = (a: number, b: number) => {
        if (b < floor) return false
        if (Math.abs(a) > limitX || Math.abs(b) > limitY) return false
        for (const other of settled) {
            const pos = other.body?.position
            if (!pos) continue
            const distance = Math.hypot(a - (pos.x ?? 0), b - (pos.y ?? 0))
            if (distance < radius + (other.body?.boundingRadius ?? radius)) return false
        }
        return true
    }
    if (fits(x, y)) return false
    let nearest = Infinity
    let target = { x, y }
    // Custo limitado mesmo numa superfície do tamanho da janela inteira.
    const step = Math.max(radius / 3, Math.max(limitX, limitY) / 32)
    for (let a = -limitX; a <= limitX; a += step) {
        for (let b = -limitY; b <= limitY; b += step) {
            const delta = (a - x) ** 2 + (b - y) ** 2
            if (delta >= nearest || !fits(a, b)) continue
            nearest = delta
            target = { x: a, y: b }
        }
    }
    if (!Number.isFinite(nearest)) return reserveBottom > 0 && placeSettled(die, settled, world)
    Object.assign(position, target)
    if (die.position) Object.assign(die.position, target)
    return true
}

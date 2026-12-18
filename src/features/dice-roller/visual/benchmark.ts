import { expandVisualResult, physicalDice } from "../dice-box-notation"
import type { DiceRollResponse } from "../types"

export function compareFaces(result: DiceRollResponse, faces: number[]) {
    const expected = physicalDice(expandVisualResult(result))
    return expected.length === faces.length && expected.every(({ value, type }, i) =>
        value === faces[i] || ((type === "d10" || type === "d100") && value === Number(type.slice(1)) && faces[i] === 0))
}

/** Mede só enquanto há animação. FPS inclui o custo dos demais palcos no modo comparativo. */
export function sampleFrames() {
    const start = performance.now()
    let last = start
    let count = 0
    let worst = 0
    let first = 0
    let frame = requestAnimationFrame(sample)
    function sample() {
        const now = performance.now()
        if (!count++) first = now - start
        worst = Math.max(worst, now - last)
        last = now
        frame = requestAnimationFrame(sample)
    }
    return () => {
        cancelAnimationFrame(frame)
        return count ? `${Math.round(first)} ms até o quadro · ${(count * 1000 / Math.max(1, last - start)).toFixed(1)} FPS · pior quadro ${Math.round(worst)} ms` : "Sem amostra de quadro"
    }
}

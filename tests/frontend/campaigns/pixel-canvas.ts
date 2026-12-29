type Rect = [number, number, number, number]
type State = { sx: number; sy: number; tx: number; ty: number; clip?: Uint8Array; fillStyle: string; globalCompositeOperation: string }

/**
 * Canvas de mentira com pixels de verdade. Cada pixel guarda, em ordem, tudo o que foi pintado nele desde a última limpeza: pintar duas
 * vezes, esquecer uma faixa ou deixar rastro muda o resultado. Só translação e escala, com o pixel pintado quando o centro é coberto.
 */
export function pixelCanvas() {
    let width = 1,
        height = 1,
        pixels: string[] = [""],
        path: Rect[] = [],
        copies = 0,
        state: State
    const stack: State[] = []
    const fresh = (): State => ({ sx: 1, sy: 1, tx: 0, ty: 0, fillStyle: "", globalCompositeOperation: "source-over" })
    function resize() {
        pixels = Array.from({ length: width * height }, () => "")
        stack.length = 0
        state = fresh()
    }
    resize()
    const inside = ([x, y, w, h]: Rect) => {
        const { sx, sy, tx, ty } = state,
            hit: number[] = []
        for (let row = 0; row < height; row++)
            for (let col = 0; col < width; col++) {
                const px = (col + 0.5 - tx) / sx,
                    py = (row + 0.5 - ty) / sy
                if (px >= x && px < x + w && py >= y && py < y + h) hit.push(row * width + col)
            }
        return hit
    }
    const visible = (rect: Rect) => inside(rect).filter((i) => !state.clip || state.clip[i])
    const ctx = {
        save: () => void stack.push({ ...state }),
        restore: () => void (state = stack.pop() ?? state),
        setTransform: (sx: number, _b: number, _c: number, sy: number, tx: number, ty: number) => void Object.assign(state, { sx, sy, tx, ty }),
        translate: (x: number, y: number) => void Object.assign(state, { tx: state.tx + x * state.sx, ty: state.ty + y * state.sy }),
        scale: (x: number, y: number) => void Object.assign(state, { sx: state.sx * x, sy: state.sy * y }),
        beginPath: () => void (path = []),
        rect: (...rect: Rect) => void path.push(rect),
        clip() {
            const next = new Uint8Array(width * height)
            for (const rect of path) for (const i of visible(rect)) next[i] = 1
            state.clip = next
        },
        fillRect: (...rect: Rect) => {
            // A cor de fundo é opaca: apaga o que estava embaixo.
            for (const i of visible(rect)) pixels[i] = state.fillStyle === "#0b1322" ? "fundo" : `${pixels[i]}+${state.fillStyle}`
        },
        clearRect: (...rect: Rect) => {
            for (const i of visible(rect)) pixels[i] = ""
        },
        drawImage(source: unknown, dx: number, dy: number) {
            if (source !== canvas || state.globalCompositeOperation !== "copy" || state.clip) throw Error("cópia inesperada")
            copies++
            const before = pixels
            pixels = before.map((_, i) => {
                const x = (i % width) - dx,
                    y = Math.floor(i / width) - dy
                return x >= 0 && y >= 0 && x < width && y < height ? before[y * width + x] : ""
            })
        },
    }
    for (const key of ["fillStyle", "globalCompositeOperation"] as const) Object.defineProperty(ctx, key, { get: () => state[key], set: (value: string) => void (state[key] = value) })
    const canvas = {
        getContext: () => ctx,
        get width() {
            return width
        },
        set width(value: number) {
            width = value
            resize()
        },
        get height() {
            return height
        },
        set height(value: number) {
            height = value
            resize()
        },
    }
    return {
        canvas: canvas as unknown as HTMLCanvasElement,
        pixels: () => [...pixels],
        /** Quantas vezes o quadro anterior foi aproveitado com deslocamento. */
        copies: () => copies,
    }
}

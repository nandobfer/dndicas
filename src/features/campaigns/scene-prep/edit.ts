import type { Dimensions } from "../maps/schema"
import { PLACE_LIMITS as L } from "./constants"
import { FULL, type ImageEdit, type Rect } from "./schema"

/** Contas do recorte, iguais na tela e no servidor. Módulo puro. As áreas são frações da imagem já girada. */

export const turned = ({ width, height }: Dimensions, rotation: ImageEdit["rotation"]): Dimensions =>
    rotation % 180 ? { width: height, height: width } : { width, height }

/** A mesma área antes do giro, para desenhar só ela a partir do arquivo. */
export function unturned({ x, y, w, h }: Rect, rotation: ImageEdit["rotation"]): Rect {
    if (rotation === 90) return { x: y, y: 1 - x - w, w: h, h: w }
    if (rotation === 180) return { x: 1 - x - w, y: 1 - y - h, w, h }
    if (rotation === 270) return { x: 1 - y - h, y: x, w: h, h: w }
    return { x, y, w, h }
}
/** Uma área da imagem original, vista depois do giro. */
export const turnedArea = (area: Rect, rotation: ImageEdit["rotation"]): Rect => unturned(area, ((360 - rotation) % 360) as ImageEdit["rotation"])
/** Gira a seleção junto com a imagem, em 90° no sentido horário. */
export const turnArea = ({ x, y, w, h }: Rect): Rect => clampRect({ x: 1 - y - h, y: x, w: h, h: w })

export function clampRect({ x, y, w, h }: Rect, min = 0.005): Rect {
    const width = Math.min(1, Math.max(min, w)),
        height = Math.min(1, Math.max(min, h))
    return { x: Math.min(1 - width, Math.max(0, x)), y: Math.min(1 - height, Math.max(0, y)), w: width, h: height }
}
/** Retângulo entre dois pontos do arraste, em qualquer direção. */
export function dragged(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
    const at = (value: number) => Math.min(1, Math.max(0, value))
    const [x, y] = [Math.min(at(a.x), at(b.x)), Math.min(at(a.y), at(b.y))]
    return clampRect({ x, y, w: Math.abs(at(a.x) - at(b.x)), h: Math.abs(at(a.y) - at(b.y)) })
}

/** Parte de `area` que cai dentro do recorte, em frações dele. Nula se ficou de fora. */
export function within(area: Rect, crop: Rect): Rect | null {
    const x = Math.max(area.x, crop.x),
        y = Math.max(area.y, crop.y)
    const w = Math.min(area.x + area.w, crop.x + crop.w) - x,
        h = Math.min(area.y + area.h, crop.y + crop.h) - y
    return w > 1e-6 && h > 1e-6 ? { x: (x - crop.x) / crop.w, y: (y - crop.y) / crop.h, w: w / crop.w, h: h / crop.h } : null
}

/** Por que uma área da imagem original já não aparece na imagem pronta. Nulo: ainda aparece, mesmo que só em parte. */
export function hiddenBy(area: Rect, edit: ImageEdit): "cover" | "crop" | null {
    const seen = turnedArea(area, edit.rotation)
    if (!within(seen, edit.area)) return "crop"
    const inside = (cover: Rect) => cover.x <= seen.x + 1e-6 && cover.y <= seen.y + 1e-6 && cover.x + cover.w >= seen.x + seen.w - 1e-6 && cover.y + cover.h >= seen.y + seen.h - 1e-6
    return edit.covers.some(({ area: cover }) => inside(cover)) ? "cover" : null
}

/** Área em pixels inteiros, sempre dentro da imagem. */
export function pixels({ x, y, w, h }: Rect, { width, height }: Dimensions) {
    const left = Math.min(width - 1, Math.max(0, Math.round(x * width))),
        top = Math.min(height - 1, Math.max(0, Math.round(y * height)))
    return { left, top, width: Math.max(1, Math.min(width - left, Math.round(w * width))), height: Math.max(1, Math.min(height - top, Math.round(h * height))) }
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
export const isFull = (area: Rect) => near(area.x, FULL.x) && near(area.y, FULL.y) && near(area.w, 1) && near(area.h, 1)
/** Só cobriu: a imagem tem o mesmo tamanho, então a grade e as paredes continuam valendo. */
export const keepsGeometry = (edit: ImageEdit) => edit.rotation === 0 && isFull(edit.area)
/** O mesmo recorte de outra vez, mudando só as coberturas: a imagem nova tem as medidas da antiga. */
export const sameGeometry = (a: ImageEdit, b: ImageEdit) => a.rotation === b.rotation && (["x", "y", "w", "h"] as const).every((key) => near(a.area[key], b.area[key]))
export const isUntouched = (edit: ImageEdit) => keepsGeometry(edit) && !edit.covers.length
export const tooLarge = ({ width, height }: Dimensions) => width > L.side || height > L.side || width * height > L.pixels

/** Resumo do recorte, para dizer na tela o que muda. */
export function editText(edit: ImageEdit): string {
    if (isUntouched(edit)) return "Imagem inteira, sem mudanças."
    const parts = [
        ...(isFull(edit.area) ? [] : ["recorte"]),
        ...(edit.rotation ? [`giro de ${edit.rotation}°`] : []),
        ...(edit.covers.length ? [edit.covers.length === 1 ? "1 área coberta" : `${edit.covers.length} áreas cobertas`] : []),
    ]
    const text = parts.join(", ")
    return `${text[0]!.toUpperCase()}${text.slice(1)}. ${keepsGeometry(edit) ? "A grade e as paredes continuam valendo." : "A grade precisa ser calibrada de novo."}`
}

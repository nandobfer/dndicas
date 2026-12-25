import sharp from "sharp"
import type { Dimensions } from "../../maps/schema"
import type { NamedContour } from "../../barriers/review"
import { diff, length } from "../../barriers/geometry"
import { detailTiles } from "../battlemaps/artwork"

const SIDE = 2048

/** Sete traços por algarismo: o servidor não depende de fonte instalada para numerar. */
const STROKES = ["M0 0H1", "M1 0V1", "M1 1V2", "M0 2H1", "M0 1V2", "M0 0V1", "M0 1H1"]
const DIGITS = ["012345", "12", "01346", "01236", "1256", "02356", "023456", "012", "0123456", "012356"].map((on) => [...on].map((n) => STROKES[+n]).join(""))
/** O número do contorno, numa etiqueta centrada no ponto. */
function tag(number: number, x: number, y: number, size: number) {
    const digits = [...String(number)].map(Number),
        width = digits.length * 1.6 - 0.6
    return `<g transform="translate(${x} ${y}) scale(${size})"><rect x="${-width / 2 - 0.7}" y="-1.7" width="${width + 1.4}" height="3.4" rx="0.7" fill="#0f172a" stroke="#ffffff" stroke-width="0.15"/>${digits
        .map((digit, i) => `<path transform="translate(${-width / 2 + i * 1.6} -1)" d="${DIGITS[digit]}" fill="none" stroke="#fde047" stroke-width="0.35" stroke-linecap="round"/>`)
        .join("")}</g>`
}

export type ReviewPicture = { art: Buffer; numbered: Buffer; tiles: { label: string; image: Buffer }[] }
/** A arte limpa e a mesma arte com os contornos numerados. As paredes usam as medidas do mapa, não as do arquivo. */
export async function reviewPicture(bytes: Buffer, map: Dimensions, contours: NamedContour[]): Promise<ReviewPicture> {
    const {
        data,
        info: { width, height },
    } = await sharp(bytes).autoOrient().resize({ width: SIDE, height: SIDE, fit: "inside", withoutEnlargement: true }).flatten().png().toBuffer({ resolveWithObject: true })
    const x = (n: number) => +((n * width) / map.width).toFixed(1),
        y = (n: number) => +((n * height) / map.height).toFixed(1),
        thick = Math.max(2, Math.max(width, height) / 400)
    const lines = contours.flatMap(({ walls }) =>
        walls.map(({ line: { a, b }, kind }) => {
            const d = `M${x(a.x)} ${y(a.y)}L${x(b.x)} ${y(b.y)}`
            return `<path d="${d}" stroke="#0f172a" stroke-width="${thick * 2}" stroke-linecap="round"/><path d="${d}" stroke="${kind === "clear" ? "#c4b5fd" : "#22d3ee"}" stroke-width="${thick}" stroke-linecap="round"/>`
        }),
    )
    const tags = contours.map(({ walls, label }) => {
        const { a, b } = walls.reduce((best, wall) => (length(diff(wall.line.b, wall.line.a)) > length(diff(best.line.b, best.line.a)) ? wall : best)).line
        return tag(+label.slice(1), x((a.x + b.x) / 2), y((a.y + b.y) / 2), Math.max(width, height) / 170)
    })
    const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join("")}${tags.join("")}</svg>`)
    const [art, numbered, tiles] = await Promise.all([
        sharp(data).jpeg({ quality: 88 }).toBuffer(),
        sharp(data).composite([{ input: overlay }]).jpeg({ quality: 88 }).toBuffer(),
        detailTiles(bytes),
    ])
    return { art, numbered, tiles }
}

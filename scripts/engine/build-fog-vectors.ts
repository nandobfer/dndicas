import { writeFileSync } from "node:fs"
import { classicCore } from "../../src/features/campaigns/engine/classic"
import { outlineOf } from "../../src/features/campaigns/exploration/geometry"
import type { FogShape } from "../../src/features/campaigns/exploration/schema"
import { rasterVisibility } from "../../src/features/campaigns/vision/raster"
import { field } from "../../src/features/campaigns/vision/geometry"
import { spatialIndex } from "../../src/features/campaigns/barriers/collision"

/**
 * Congela em `tests/fixtures/vtt-engine/fog.json` o que a exploração em TypeScript responde. Um valor existente que mude é regressão, e
 * mudaria o que já está gravado: só rode de novo ao acrescentar casos.
 */
const { fog } = classicCore
/** Valores seguidos iguais: `[valor, quantos, valor, quantos…]`. */
const pack = (bytes: ArrayLike<number>) => {
    const runs: number[] = []
    for (let i = 0; i < bytes.length; i++) {
        if (runs.length && runs.at(-2) === bytes[i]) runs[runs.length - 1]++
        else runs.push(bytes[i], 1)
    }
    return runs
}
let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647

const every = (width: number, height: number, seen: (x: number, y: number) => number) => ({ width, height, seen: Uint8Array.from({ length: width * height }, (_, i) => seen(i % width, Math.floor(i / width))) })
/** A visão oficial de um observador numa cena pequena, com a regra do ambiente. */
function sight(base: number, dark: number, lit: boolean) {
    const tree = spatialIndex([{ a: { x: 40, y: 0 }, b: { x: 40, y: 22 } }, { a: { x: 40, y: 25 }, b: { x: 40, y: 64 } }]),
        light = lit ? [{ ...field({ x: 20.5, y: 20.5 }, 50, 0, 360, tree), bright: 9, power: 1, color: [1, 1, 1] }] : [],
        view = { base, tone: [1, 1, 1], observers: [{ ...field({ x: 12.5, y: 23.5 }, 60, 0, 360, tree), dark }], lights: light },
        { mask } = rasterVisibility(view, [0, 0, 70, 50])
    return { width: 70, height: 50, seen: mask }
}
const discover = Object.entries({
    "nada visto": every(256, 256, () => 0),
    "tudo visto": every(256, 256, () => 1),
    "um ponto só": every(1, 1, () => 2),
    "primeiro e último bit de cada byte": every(256, 3, (x) => Number(x % 8 === 0 || x % 8 === 7)),
    "borda parcial na largura": every(13, 256, (x, y) => Number((x + y) % 3 === 0)),
    "borda parcial na altura": every(256, 5, (x, y) => (x * y) % 3),
    "borda parcial nos dois lados": every(37, 21, (x, y) => Number(x === 36 || y === 20)),
    "passagem estreita com luz": sight(0, 0, true),
    "ambiente escuro sem luz": sight(0, 0, false),
    "visão no escuro": sight(0, 25, false),
    "ambiente claro": sight(0.5, 0, false),
    "pontos soltos": every(200, 90, () => Math.floor(random() * 3)),
}).map(([name, { width, height, seen }]) => ({ name, width, height, seen: pack(seen), tile: pack(fog.discover(seen, width, height)) }))

const p = (x: number, y: number) => ({ x, y })
const shapes: [string, FogShape, number, number][] = [
    ["pincel num ponto", { kind: "brush", radius: 20, points: [p(100, 100)] }, 600, 400],
    ["pincel mínimo", { kind: "brush", radius: 1, points: [p(3, 3)] }, 600, 400],
    ["pincel com amostras distantes", { kind: "brush", radius: 13.7, points: [p(20.3, 30.1), p(480.9, 300.2), p(500, 40)] }, 600, 400],
    ["pincel parado e na vertical", { kind: "brush", radius: 9, points: [p(256, 200), p(256, 200), p(256, 320)] }, 600, 400],
    ["pincel na horizontal, na divisa das faixas", { kind: "brush", radius: 6.5, points: [p(200, 256), p(320, 256)] }, 600, 400],
    ["pincel fora da borda", { kind: "brush", radius: 40, points: [p(0, 0), p(600, 400)] }, 600, 400],
    ["pincel maior que o mapa", { kind: "brush", radius: 256, points: [p(10, 10)] }, 30, 20],
    ["retângulo", { kind: "rect", points: [p(250.5, 250.5), p(260, 262)] }, 600, 400],
    ["retângulo ao contrário", { kind: "rect", points: [p(260, 262), p(250.5, 250.5)] }, 600, 400],
    ["retângulo do mapa inteiro", { kind: "rect", points: [p(0, 0), p(300, 270)] }, 300, 270],
    ["retângulo sem área", { kind: "rect", points: [p(50, 50), p(50, 90)] }, 600, 400],
    ["pontos 255 e 256", { kind: "rect", points: [p(255, 255), p(257, 257)] }, 600, 400],
    ["polígono côncavo", { kind: "polygon", points: [p(20, 20), p(280, 30), p(150, 140), p(270, 290), p(30, 280), p(110, 150)] }, 600, 400],
    ["polígono que se cruza", { kind: "polygon", points: [p(20, 20), p(300, 300), p(300, 20), p(20, 300)] }, 320, 310],
    ["polígono com muitos dentes", { kind: "polygon", points: Array.from({ length: 128 }, (_, i) => p(4 * i + random() * 3, i % 2 ? 20 + random() * 30 : 260 + random() * 60)) }, 520, 400],
]
const shape = shapes.map(([name, drawn, width, height]) => {
    const outline = outlineOf(drawn),
        tiles = [...fog.shape(outline, width, height)].sort(([a], [b]) => (a < b ? -1 : 1))
    return { name, points: outline.points.map(({ x, y }) => [x, y]), radius: outline.radius, width, height, tiles: tiles.map(([key, tile]) => [key, pack(tile)]) }
})

const tileOf = (name: string) => shapes.filter(([n]) => n === name).flatMap(([, drawn, w, h]) => [...fog.shape(outlineOf(drawn), w, h).values()])[0]
const [a, b, empty] = [tileOf("polígono côncavo"), tileOf("pincel num ponto"), new Uint8Array(8192)]
const pairs: [string, Uint8Array, Uint8Array][] = [["parcial", a, b], ["repetida", a, a], ["num fragmento vazio", empty, b], ["sem nada a mudar", b, empty], ["contida", new Uint8Array(8192).fill(255), a]]
const merge = pairs.flatMap(([name, tile, delta]) =>
    [false, true].map((remove) => {
        const out = fog.merge(tile, delta, remove)
        return { name: `${name}, ${remove ? "remoção" : "união"}`, tile: pack(tile), delta: pack(delta), remove, changed: out.changed, out: pack(out.tile) }
    }),
)
const alpha = [[256, 256], [256, 9], [130, 200], [1, 1]].map(([width, height]) => ({ width, height, tile: pack(a), out: pack(fog.alpha(a, width, height).filter((_, i) => i % 4 === 3)) }))
/** Os extremos, os pontos em que o arredondamento muda e uma amostra das cores, com o alfa dos dois lados do corte. */
const colors = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], ...Array.from({ length: 1019 }, () => [0, 0, 0].map(() => Math.floor(random() * 256)))]
const pixels = Uint8ClampedArray.from(colors.flatMap((c, i) => [...c, i % 5 ? 255 : 90])),
    mask = Uint8ClampedArray.from(colors.flatMap((_, i) => [9, 9, 9, i < 5 ? 255 : [0, 127, 128, 255, 255][i % 5]]))
const darken = { pixels: [...pixels], mask: [...mask], out: [...fog.darken(pixels, mask)] }

const lines = (list: object[]) => `[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]`
writeFileSync("tests/fixtures/vtt-engine/fog.json", `{"discover":${lines(discover)},\n"shape":${lines(shape)},\n"merge":${lines(merge)},\n"alpha":${lines(alpha)},\n"darken":${JSON.stringify(darken)}}\n`)
console.log(`${discover.length + shape.length + merge.length + alpha.length + 1} casos`)

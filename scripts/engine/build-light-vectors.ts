import { writeFileSync } from "node:fs"
import type { Lamp, LightRect, Segment } from "../../src/features/vtt-engine/contracts"
import { resolveSightSegments } from "../../src/features/campaigns/barriers/geometry"
import type { Graph } from "../../src/features/campaigns/barriers/schema"
import { classicCore } from "../../src/features/campaigns/engine/classic"
import { masterTone } from "../../src/features/campaigns/vision/master-light"
import { lampOf } from "../../src/features/campaigns/vision/perception"
import { daylight, type Ambient } from "../../src/features/campaigns/vision/schema"

/**
 * Congela em `tests/fixtures/vtt-engine/light.json` o que a luz do mestre em TypeScript responde. Um valor existente que mude é regressão:
 * só rode de novo ao acrescentar casos.
 */
type Quad = [number, number, number, number]
type Torch = { at?: [number, number]; rotation?: number; bright?: number; dim?: number; angle?: number; direction?: number; intensity?: number; color?: string }
type Case = { name: string; lamps: Torch[]; walls?: Quad[]; ambient?: Ambient; rect?: LightRect; step?: number }

const dark: Ambient = { ...daylight, level: "dark" },
    dim: Ambient = { ...daylight, level: "dim" }
const lamp = ({ at = [20, 12], rotation = 0, bright = 8, dim = 8, angle = 360, direction = 0, intensity = 1, color = "#ffbb66" }: Torch): Lamp =>
    lampOf({ position: { x: at[0], y: at[1] }, rotation }, { bright, dim, angle, direction, intensity, color }, 1)
const seg = ([ax, ay, bx, by]: Quad): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } })
const quad = ({ a, b }: Segment): Quad => [a.x, a.y, b.x, b.y]
/** Parede ao lado da tocha, pela mesma função que a mesa usa. */
const wall = (kind: object, door?: object) =>
    resolveSightSegments({
        enabled: true,
        vertices: [{ id: "a", x: 26, y: -6, revision: 0 }, { id: "b", x: 26, y: 30, revision: 0 }],
        walls: [{ id: "w", a: "a", b: "b", revision: 0, ...kind }],
        doors: door ? [{ id: "d", wall: "w", start: 0.4, end: 0.6, open: false, locked: false, secret: false, revision: 0, ...door }] : [],
    } as unknown as Graph).map(quad)
const red = { color: "#ff0000" },
    blue = { color: "#0000ff", at: [27, 12] as [number, number] },
    white = { color: "#ffffff" }

const cases: Case[] = [
    { name: "sem fontes, no escuro", lamps: [] },
    { name: "tocha no escuro", lamps: [{}] },
    { name: "tocha na penumbra", lamps: [{}], ambient: dim },
    { name: "tocha em luz plena", lamps: [{}], ambient: daylight },
    { name: "ambiente colorido", lamps: [{ intensity: 0.4 }], ambient: { ...dim, color: "#3355ff" } },
    { name: "luz forte sem penumbra sob ambiente vermelho", lamps: [{ ...white, dim: 0, bright: 14 }], ambient: { ...dark, color: "#ff0000" } },
    { name: "intensidade parcial", lamps: [{ ...white, intensity: 0.5 }] },
    { name: "mais fraca que o piso", lamps: [{ ...white, intensity: 0.3 }] },
    { name: "fraca e sem penumbra", lamps: [{ ...white, intensity: 0.3, dim: 0, bright: 16 }] },
    { name: "sem alcance", lamps: [{ bright: 0, dim: 0 }] },
    { name: "cores sobrepostas", lamps: [red, blue, { color: "#00ff00", intensity: 0.4, at: [22, 18] }] },
    { name: "cores sobrepostas em outra ordem", lamps: [{ color: "#00ff00", intensity: 0.4, at: [22, 18] }, blue, red] },
    { name: "luzes fracas cruzadas", lamps: [{ ...white, intensity: 0.3, at: [8, 12] }, { ...white, intensity: 0.3, dim: 0, at: [27, 12] }] },
    { name: "parede fechada", lamps: [{}], walls: wall({}) },
    { name: "porta fechada", lamps: [{}], walls: wall({}, {}) },
    { name: "porta aberta", lamps: [{}], walls: wall({}, { open: true }) },
    { name: "porta aberta e trancada", lamps: [{}], walls: wall({}, { open: true, locked: true }) },
    { name: "parede invisível não faz sombra", lamps: [{}], walls: wall({ seeThrough: true }) },
    { name: "beirada do vazio não faz sombra", lamps: [{}], walls: wall({ void: true }) },
    { name: "a parede tapa uma fonte e a outra fica livre", lamps: [red, { ...blue, at: [34, 12] }], walls: wall({}) },
    { name: "cone girado com o token", lamps: [{ angle: 60, direction: 30, rotation: 45 }] },
    { name: "cone de meia volta", lamps: [{ angle: 180, direction: 90 }] },
    { name: "cone quase inteiro", lamps: [{ angle: 359, direction: -170 }] },
    { name: "cone com parede", lamps: [{ angle: 90, bright: 16 }], walls: wall({}, { open: true }) },
    { name: "parede na mesma linha da fonte", lamps: [{ at: [20.5, 12.5] }], walls: [[25, 12.5, 32, 12.5], [20.5, 4, 20.5, 8]] },
    { name: "fonte sobre a ponta da parede", lamps: [{ at: [20.5, 12.5] }], walls: [[20.5, 12.5, 30, 20]] },
    { name: "fonte encostada na parede", lamps: [{ at: [25.999, 12] }], walls: wall({}) },
    { name: "canto entre duas paredes", lamps: [{}], walls: [[26, 2, 26, 16], [26, 16, 12, 18], [10, 4, 14, 9]] },
    { name: "posição quebrada", lamps: [{ at: [19.37, 11.81], bright: 7.3, dim: 6.1 }], walls: [[25.3, 1.7, 23.9, 20.2]] },
    { name: "resolução 1:2", lamps: [red, blue], walls: wall({}, { open: true }), step: 2 },
    { name: "resolução 1:4 em recorte que não divide", lamps: [{}], rect: [3, 1, 37, 23], step: 4 },
    { name: "um ponto por recorte", lamps: [{}], rect: [16, 8, 8, 8], step: 16 },
    { name: "recorte afastado da origem", lamps: [{ at: [100_020, 100_012] }], walls: [[100_026, 99_990, 100_026, 100_030]], rect: [100_000, 100_000, 40, 24] },
    { name: "fonte fora do recorte", lamps: [{ at: [-4, 30] }], rect: [0, 0, 40, 24] },
]
/** Mais de uma folha do índice, com fontes em vários cantos. */
let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
cases.push({
    name: "muitas paredes soltas",
    walls: Array.from({ length: 60 }, () => {
        const x = random() * 60 - 10,
            y = random() * 44 - 10
        return [x, y, x + random() * 8 - 4, y + random() * 8 - 4]
    }),
    lamps: Array.from({ length: 6 }, (_, i) => ({ at: [random() * 40, random() * 24], intensity: 0.3 + random() * 0.7, color: ["#ffbb66", "#66ccff", "#ffffff"][i % 3] })),
})

/** Passo da mistura guardada: a conferência da máscara já cobre todos os pontos. */
const MIX = 8
const data = cases.map(({ name, lamps: torches, walls = [], ambient = dark, rect = [0, 0, 40, 24], step = 1 }) => {
    const lamps = torches.map(lamp),
        tone = masterTone(ambient),
        light = classicCore.light.prepare(walls.map(seg)),
        tile = light.master(lamps, tone, rect, step),
        rgb = Array.from(tile.data).flatMap((value, i) => (i % 4 === 3 ? [] : [value.toString(16).padStart(2, "0")]))
    return {
        name,
        walls,
        // O Rust recebe seno e cosseno prontos: não dependem da biblioteca matemática de cada alvo.
        lamps: lamps.map((l) => ({ ...l, cos: Math.cos((l.direction * Math.PI) / 180), sin: Math.sin((l.direction * Math.PI) / 180), limit: Math.cos((l.angle * Math.PI) / 180 / 2) })),
        tone,
        rect,
        step,
        rows: Array.from({ length: tile.height }, (_, i) => rgb.slice(i * tile.width * 3, (i + 1) * tile.width * 3).join("")),
        mix: { step: MIX, values: Array.from(light.channels(lamps, rect, MIX)) },
    }
})
writeFileSync("tests/fixtures/vtt-engine/light.json", `[\n${data.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`)
console.log(`${data.length} casos`)

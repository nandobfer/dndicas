import { writeFileSync } from "node:fs"
import type { Lamp, LightRect, Segment, Watcher } from "../../src/features/vtt-engine/contracts"
import { classicCore } from "../../src/features/campaigns/engine/classic"
import { lampOf, watcherOf } from "../../src/features/campaigns/vision/perception"

/**
 * Congela em `tests/fixtures/vtt-engine/sight.json` o que a visão do jogador em TypeScript responde. Um valor existente que mude é
 * regressão: só rode de novo ao acrescentar casos.
 */
type Quad = [number, number, number, number]
type Eye = { at?: [number, number]; rotation?: number; range?: number; dark?: number; angle?: number; direction?: number }
type Torch = { at?: [number, number]; bright?: number; dim?: number; angle?: number; direction?: number; intensity?: number; color?: string }
type Case = { name: string; eyes: Eye[]; lamps?: Torch[]; walls?: Quad[]; rect?: LightRect; step?: number }

const eye = ({ at = [12, 12], rotation = 0, range = 14, dark = 0, angle = 360, direction = 0 }: Eye): Watcher =>
    watcherOf({ position: { x: at[0], y: at[1] }, rotation, sight: { range, dark, angle, direction } } as Parameters<typeof watcherOf>[0], 1)
const lamp = ({ at = [20, 12], bright = 5, dim = 5, angle = 360, direction = 0, intensity = 1, color = "#ffbb66" }: Torch): Lamp =>
    lampOf({ position: { x: at[0], y: at[1] }, rotation: 0 }, { bright, dim, angle, direction, intensity, color }, 1)
const seg = ([ax, ay, bx, by]: Quad): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } })
const wall: Quad[] = [[18, -6, 18, 30]],
    door: Quad[] = [[18, -6, 18, 8], [18, 16, 18, 30]]

const cases: Case[] = [
    { name: "sem observadores", eyes: [], lamps: [{}] },
    { name: "visão comum sem luz", eyes: [{}] },
    { name: "visão comum com tocha", eyes: [{}], lamps: [{}] },
    { name: "visão no escuro menor que o alcance", eyes: [{ dark: 6 }], lamps: [{}] },
    { name: "visão no escuro maior que o alcance", eyes: [{ range: 6, dark: 20 }] },
    { name: "alcance zero", eyes: [{ range: 0, dark: 5 }] },
    { name: "dois observadores", eyes: [{ at: [8, 8], range: 7 }, { at: [28, 14], range: 9 }], lamps: [{}] },
    { name: "o que vê no escuro prevalece, primeiro", eyes: [{ dark: 14 }, { at: [18, 12] }] },
    { name: "o que vê no escuro prevalece, por último", eyes: [{ at: [18, 12] }, { dark: 14 }] },
    { name: "parede fechada", eyes: [{ dark: 8 }], lamps: [{}], walls: wall },
    { name: "porta aberta", eyes: [{ dark: 8 }], lamps: [{}], walls: door },
    { name: "a tocha ilumina o que a parede esconde do observador", eyes: [{}], lamps: [{ at: [26, 12] }], walls: wall },
    { name: "um observador de cada lado da parede", eyes: [{}, { at: [28, 12], dark: 5 }], lamps: [{ at: [14, 12] }], walls: wall },
    { name: "cone girado com o token", eyes: [{ angle: 60, direction: 30, rotation: 45, dark: 7 }], lamps: [{}] },
    { name: "cone de meia volta com parede", eyes: [{ angle: 180 }], lamps: [{}], walls: door },
    { name: "cores sobrepostas", eyes: [{ at: [20, 12] }], lamps: [{ color: "#ff0000" }, { at: [26, 12], color: "#0000ff", intensity: 0.4 }] },
    { name: "luz sem intensidade", eyes: [{}], lamps: [{ intensity: 0 }] },
    { name: "observador encostado na parede", eyes: [{ at: [17.999, 12], dark: 9 }], walls: wall },
    { name: "observador sobre a ponta da parede", eyes: [{ at: [20.5, 12.5], dark: 9 }], walls: [[20.5, 12.5, 30, 20]] },
    { name: "posição quebrada", eyes: [{ at: [11.37, 9.81], range: 13.3, dark: 6.7 }], lamps: [{ at: [19.41, 11.2] }], walls: [[15.3, 1.7, 13.9, 20.2]] },
    { name: "resolução 1:2", eyes: [{ dark: 6 }], lamps: [{}], walls: door, step: 2 },
    { name: "resolução 1:4 em recorte que não divide", eyes: [{ dark: 6 }], lamps: [{}], rect: [3, 1, 37, 23], step: 4 },
    { name: "recorte afastado da origem", eyes: [{ at: [100_012, 100_012], dark: 6 }], walls: [[100_018, 99_990, 100_018, 100_030]], rect: [100_000, 100_000, 40, 24] },
    { name: "observador fora do recorte", eyes: [{ at: [-4, 12], dark: 8 }], lamps: [{ at: [4, 12] }] },
]
let seed = 11
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
cases.push({
    name: "muitas paredes e observadores",
    walls: Array.from({ length: 60 }, () => {
        const x = random() * 60 - 10,
            y = random() * 44 - 10
        return [x, y, x + random() * 8 - 4, y + random() * 8 - 4]
    }),
    eyes: Array.from({ length: 5 }, (_, i) => ({ at: [random() * 40, random() * 24], range: 8 + random() * 8, dark: i % 2 ? 4 : 0, angle: i === 4 ? 120 : 360 })),
    lamps: Array.from({ length: 5 }, () => ({ at: [random() * 40, random() * 24], intensity: 0.3 + random() * 0.7 })),
})

const rad = Math.PI / 180
/** O Rust recebe seno e cosseno prontos. */
const turned = <T extends { direction: number; angle: number }>(item: T) => ({ ...item, cos: Math.cos(item.direction * rad), sin: Math.sin(item.direction * rad), limit: Math.cos((item.angle * rad) / 2) })
const data = cases.map(({ name, eyes, lamps: torches = [], walls = [], rect = [0, 0, 40, 24], step = 1 }) => {
    const watchers = eyes.map(eye),
        lamps = torches.map(lamp),
        { mask, channels, width, height } = classicCore.sight.prepare(walls.map(seg)).area(watchers, lamps, rect, step)
    return {
        name,
        walls,
        watchers: watchers.map(turned),
        lamps: lamps.map(turned),
        rect,
        step,
        rows: Array.from({ length: height }, (_, i) => mask.subarray(i * width, (i + 1) * width).join("")),
        // Um ponto a cada sete: passa por todas as colunas e linhas sem guardar tudo.
        mix: Array.from(channels).filter((_, i) => Math.floor(i / 5) % 7 === 0),
    }
})
writeFileSync("tests/fixtures/vtt-engine/sight.json", `[\n${data.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`)
console.log(`${data.length} casos`)

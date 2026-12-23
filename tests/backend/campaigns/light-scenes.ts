import type { Segment } from "@/features/campaigns/barriers/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { daylight, normal, type Ambient, type Light, type Sight } from "@/features/campaigns/vision/schema"
import type { Source } from "@/features/campaigns/vision/perception"

export const grid = { ...initialGrid, size: 50, distance: 5, enabled: true, opacity: 1 }
export const size = { width: 400, height: 200 }
const torch: Light = { enabled: true, bright: 5, dim: 5, angle: 360, direction: 0, intensity: 0.8, color: "#ffbb66" }
const at = (id: string, x: number, y: number, extra: Partial<Source> = {}): Source => ({
    ...newToken({ kind: "pseudo", name: "Fonte" }, id, 1, { x, y }, 0),
    public: true,
    ...extra,
})
const hero = (id: string, x: number, y: number, responsible: string, sight: Partial<Sight> = {}): Source =>
    at(id, x, y, { kind: "character", responsible, sight: { ...normal, range: 40, ...sight } } as Partial<Source>)
const wall = (x: number, from = 0, to: number = size.height): Segment => ({ a: { x, y: from }, b: { x, y: to } })
export type LightScene = { name: string; items: Source[]; walls: Segment[]; ambient: Ambient }
const dark: Ambient = { ...daylight, level: "dark" }
const doorway = (open: boolean): Segment[] => (open ? [wall(150, 0, 80), wall(150, 120)] : [wall(150, 0, 80), wall(150, 80, 120), wall(150, 120)])

/** Cenários de referência da luz do jogador `j`. Os valores esperados ficam fixos nos testes. */
export const scenes: LightScene[] = [
    {
        name: "várias luzes coloridas e parede",
        items: [
            hero("1", 100, 100, "j", { dark: 5 }),
            at("2", 200, 100, { light: torch }),
            at("3", 200, 60, { light: { ...torch, bright: 2, dim: 2, intensity: 0.5, color: "#3366ff" } }),
        ],
        walls: [wall(260)],
        ambient: { ...dark, color: "#ccddff" },
    },
    {
        name: "visão no escuro sem nenhuma luz",
        items: [hero("1", 100, 100, "j", { dark: 5 })],
        walls: [],
        ambient: dark,
    },
    {
        name: "cone de visão e cone de luz",
        items: [
            hero("1", 100, 100, "j", { angle: 90, direction: 0 }),
            at("2", 200, 100, { rotation: 90, light: { ...torch, angle: 60, color: "#ffffff" } }),
        ],
        walls: [],
        ambient: { ...daylight, level: "dim", intensity: 0.5 },
    },
    ...[false, true].map((open) => ({
        name: open ? "porta aberta" : "porta fechada",
        items: [hero("1", 100, 100, "j"), at("2", 200, 100, { light: torch })],
        walls: doorway(open),
        ambient: dark,
    })),
    {
        name: "visão compartilhada",
        items: [hero("1", 60, 100, "j", { range: 5 }), hero("2", 330, 100, "k", { range: 5 }), at("3", 330, 100, { light: torch })],
        walls: [wall(200)],
        ambient: { ...daylight, level: "dim", shared: true, color: "#ccddff" },
    },
]

/**
 * RGBA e marca de visão no escuro por ponto, obtidos com o cálculo do servidor anterior à DND-152.
 * São fixos de propósito: não recalcule com `perception` nem `maskRaw` ao mudar a luz.
 */
export const expected: Record<string, Record<string, number[]>> = {
    "várias luzes coloridas e parede": {
        "200,100": [203, 149, 81, 255, 0],
        "200,180": [71, 52, 28, 255, 0],
        "200,80": [135, 115, 113, 255, 0],
        "60,100": [115, 115, 115, 255, 1],
        "130,100": [255, 187, 102, 255, 0],
        "280,100": [0, 0, 0, 0, 0],
        "20,20": [0, 0, 0, 0, 0],
    },
    "visão no escuro sem nenhuma luz": {
        "100,100": [115, 115, 115, 255, 1],
        "149,100": [115, 115, 115, 255, 1],
        "152,100": [0, 0, 0, 0, 0],
        "100,60": [115, 115, 115, 255, 1],
    },
    "cone de visão e cone de luz": {
        "160,100": [61, 61, 61, 255, 0],
        "60,100": [0, 0, 0, 0, 0],
        "200,150": [158, 158, 158, 255, 0],
        "200,60": [61, 61, 61, 255, 0],
        "100,150": [0, 0, 0, 0, 0],
        "300,100": [61, 61, 61, 255, 0],
    },
    "porta fechada": {
        "130,100": [0, 0, 0, 0, 0],
        "200,100": [0, 0, 0, 0, 0],
        "170,100": [0, 0, 0, 0, 0],
    },
    "porta aberta": {
        "130,100": [103, 75, 41, 255, 0],
        "200,100": [203, 149, 81, 255, 0],
        "170,100": [178, 130, 71, 255, 0],
        "200,40": [0, 0, 0, 0, 0],
        "130,40": [0, 0, 0, 0, 0],
    },
    "visão compartilhada": {
        "60,100": [98, 106, 122, 255, 0],
        "330,100": [188, 159, 127, 255, 0],
        "300,100": [163, 140, 114, 255, 0],
        "150,100": [0, 0, 0, 0, 0],
        "360,130": [151, 131, 108, 255, 0],
    },
}

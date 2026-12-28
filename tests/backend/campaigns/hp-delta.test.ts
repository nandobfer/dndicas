import { expect, it } from "vitest"
import { MAX_HP_DELTA, parseHpDelta } from "@/features/campaigns/combat/hp-delta"
import { anchorBox } from "@/features/campaigns/tokens/geometry"

it.each([
    ["-5", { action: "damage", amount: 5 }],
    ["+5", { action: "heal", amount: 5 }],
    [" +12 ", { action: "heal", amount: 12 }],
    ["-007", { action: "damage", amount: 7 }],
    [`-${MAX_HP_DELTA}`, { action: "damage", amount: MAX_HP_DELTA }],
])("lê %s como ajuste", (text, change) => expect(parseHpDelta(text)).toEqual(change))
it.each(["", " ", "5", "+", "-", "--5", "+-5", "- 5", "1.5", "-1.5", "+1,5", "+5a", "cinco", "+1e3", "+0", "-0", `+${MAX_HP_DELTA + 1}`])(
    "recusa %j",
    (text) => expect(parseHpDelta(text)).toBeUndefined(),
)

const area = { left: 100, top: 50, width: 800, height: 600 }
it("ancora no token em coordenadas da tela", () =>
    expect(anchorBox({ x: 300, y: 200 }, { x: 370, y: 270 }, area)).toEqual({ x: 400, y: 250, width: 70, height: 70 }))
it("recorta pela área do mapa quando o token sai da tela", () =>
    expect(anchorBox({ x: -500, y: -90 }, { x: -430, y: -20 }, area)).toEqual({ x: 100, y: 50, width: 0, height: 0 }))
it("com o token cobrindo o mapa, vira a linha do topo para o painel caber", () =>
    expect(anchorBox({ x: -50, y: -50 }, { x: 2000, y: 2000 }, area)).toEqual({ x: 100, y: 50, width: 800, height: 0 }))

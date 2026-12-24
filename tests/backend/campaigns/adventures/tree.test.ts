import { describe, expect, it } from "vitest"
import { firstLevel, shiftLevels } from "@/features/campaigns/adventures/levels"
import { copyTree, emptySelection, selectionOf, withExtras } from "@/features/campaigns/adventures/tree"
import type { CopyItemDto } from "@/features/campaigns/adventures/types"

const item = (id: string, type: CopyItemDto["type"], over: Partial<CopyItemDto> = {}): CopyItemDto => ({ id, type, title: id, kind: null, parentId: null, order: 0, levels: null, bytes: 0, change: "none", born: false, players: false, ...over })
const items = [
    item("cap", "node", { kind: "chapter" }),
    item("sessao2", "node", { kind: "session", parentId: "cap", order: 2 }),
    item("sessao1", "node", { kind: "session", parentId: "cap", order: 1 }),
    item("luta", "encounter", { parentId: "sessao1" }),
    item("solto", "node", { kind: "fact", parentId: "sumiu" }),
    item("Varn", "entry", { kind: "npc" }),
    item("Ponte", "entry", { kind: "location" }),
    item("mapa", "map"),
]

describe("árvore do que levar", () => {
    const tree = copyTree(items)

    it("mostra o plano na ordem dele e o resto por tipo, sem perder quem ficou sem pai", () => {
        expect(tree[0]).toMatchObject({ id: "cap", children: [{ id: "sessao1", children: [{ key: "luta" }] }, { key: "sessao2" }] })
        expect(tree[1]).toMatchObject({ children: [{ key: "solto" }] })
        expect(tree.slice(2).map((group) => group.children.length)).toEqual([1, 1, 1])
    })

    it("um capítulo inteiro vai pelo id dele; em parte, só o que foi marcado", () => {
        expect(selectionOf(tree, items, new Set(["luta", "sessao2"]))).toMatchObject({ all: false, nodes: ["cap"] })
        expect(selectionOf(tree, items, new Set(["luta"])).nodes).toEqual(["sessao1"])
        expect(selectionOf(tree, items, new Set(["sessao2", "Varn", "mapa"]))).toMatchObject({ nodes: ["sessao2"], entries: ["Varn"], maps: ["mapa"] })
    })

    it("um grupo da tela não é um item: marcar todos os registros leva cada um", () => {
        expect(selectionOf(tree, items, new Set(["Varn", "Ponte"])).entries.sort()).toEqual(["Ponte", "Varn"])
    })

    it("o recomendado entra uma vez, sem mexer na escolha original", () => {
        const chosen = { ...emptySelection(), entries: ["Varn"] }
        expect(withExtras(chosen, items, new Set(["Varn", "mapa"]))).toMatchObject({ entries: ["Varn"], maps: ["mapa"] })
        expect(chosen.maps).toEqual([])
    })
})

describe("níveis para o segundo grupo", () => {
    it("desloca sem sair de 1 a 20", () => {
        expect(shiftLevels({ from: 3, to: 5 }, 2)).toEqual({ from: 5, to: 7 })
        expect(shiftLevels({ from: 2, to: 4 }, -3)).toEqual({ from: 1, to: 1 })
        expect(shiftLevels({ from: 18, to: 20 }, 4)).toEqual({ from: 20, to: 20 })
    })
    it("parte do primeiro capítulo que diz o seu nível", () => {
        expect(firstLevel([])).toBeNull()
        expect(firstLevel([{ levels: { from: 3, to: 4 } }, { levels: { from: 5, to: 6 } }])).toBe(3)
    })
})

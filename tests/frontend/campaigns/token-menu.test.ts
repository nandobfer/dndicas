import { describe, expect, it, vi } from "vitest"
import { isMenuKey, type Action } from "@/features/campaigns/table/editor/commands"
import { tokenMenu, tokenMenuTitle, type TokenMenu } from "@/features/campaigns/table/editor/token-menu"
import { pendingBoard } from "@/features/campaigns/tokens/reconciliation"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import { exclusion, visibilityLabel } from "@/features/campaigns/tokens/visibility"

let order = 0
const token = (id: string, patch: Partial<View> = {}) =>
    ({
        ...newToken({ kind: "npc", npcId: "n", name: id }, id, 1, { x: 0, y: 0 }, ++order),
        color: "#ffffff",
        canMove: true,
        canFrame: true,
        ...patch,
    }) as View
const lamp = (id: string, patch: Partial<View> = {}) => token(id, { kind: "pseudo", hidden: true, layer: "master", ...patch } as Partial<View>)
function open(tokens: View[], patch: Partial<TokenMenu> = {}) {
    const send = vi.fn(),
        select = vi.fn()
    const actions = tokenMenu({ items: tokens, tokens, drawings: 0, owner: true, sheet: [], send, inspect: vi.fn(), select, ...patch })
    const find = (label: string, list: Action[] = actions) => list.find((a) => a.label === label)
    return { actions, send, select, find, labels: actions.map((a) => a.label) }
}
const ids = (send: ReturnType<typeof vi.fn>) => send.mock.lastCall![0].targets.map((t: { id: string }) => t.id)

describe("estado e elegibilidade", () => {
    it("explica por que cada token é privado", () => {
        expect(exclusion(token("a"))).toBeUndefined()
        expect([lamp("l"), token("m", { layer: "master" }), token("s", { missing: true })].map((t) => exclusion(t))).toEqual(["pseudo", "master", "missing"])
        expect(visibilityLabel(token("a"))).toBe("Visível aos jogadores")
        expect(visibilityLabel(token("a", { hidden: true }))).toBe("Oculto dos jogadores")
        expect(visibilityLabel(token("m", { layer: "master" }))).toBe("Na camada Mestre, só o mestre vê")
    })
    it("resume o estado no topo do menu", () => {
        expect(tokenMenuTitle([token("Goblin", { hidden: true })], 0)).toBe("Goblin · Oculto dos jogadores")
        expect(tokenMenuTitle([token("a", { hidden: true }), token("b", { hidden: true }), token("c")], 0)).toBe("3 selecionados · 2 ocultos, 1 visível")
        expect(tokenMenuTitle([token("a")], 1)).toBe("2 selecionados · 1 visível")
        expect(tokenMenuTitle([lamp("l"), token("m", { layer: "master" })], 0)).toBe("2 selecionados · 2 ficam de fora: 1 marcador privado, 1 na camada Mestre")
    })
})
describe("visibilidade", () => {
    it("põe a ação do token único em primeiro lugar, com o destino certo", () => {
        const { actions, send } = open([token("a", { hidden: true })])
        expect(actions[0]).toMatchObject({ label: "Mostrar aos jogadores", affects: ["a"] })
        actions[0].run!()
        expect(send).toHaveBeenCalledExactlyOnceWith({ action: "visibility", scope: "single", hidden: false, targets: [{ id: "a", revision: 1 }] })
        expect(open([token("a")]).labels[0]).toBe("Ocultar dos jogadores")
    })
    it("numa seleção mista leva todos ao mesmo destino e omite o que não teria efeito", () => {
        const mixed = open([token("a", { hidden: true }), token("b")])
        expect(mixed.labels.slice(0, 2)).toEqual(["Mostrar selecionados (2)", "Ocultar selecionados (2)"])
        mixed.actions[1].run!()
        expect(mixed.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scope: "selection", hidden: true }))
        expect(ids(mixed.send)).toEqual(["a", "b"])
        expect(open([token("a"), token("b")]).labels).not.toContain("Mostrar selecionados (2)")
    })
    it("explica quem fica de fora e não manda esses tokens", () => {
        const { actions, send } = open([token("a"), token("b"), lamp("l")], { drawings: 1 })
        expect(actions[0]).toMatchObject({ label: "Ocultar selecionados (2)", hint: "1 fica de fora: marcador privado. Desenhos não são afetados", affects: ["a", "b"] })
        actions[0].run!()
        expect(ids(send)).toEqual(["a", "b"])
    })
    it("separa só este token do grupo inteiro, e a luz do grupo não entra", () => {
        const items = [token("a", { hidden: true, groupId: "g" }), token("b", { groupId: "g" }), lamp("luz", { groupId: "g" }), token("c")]
        const { actions, labels, send, find, select } = open([items[0]], { items })
        expect(labels.slice(0, 3)).toEqual(["Mostrar aos jogadores", "Mostrar grupo (2)", "Ocultar grupo (2)"])
        expect(actions[0].hint).toBe("Só este token")
        expect(actions[1]).toMatchObject({ hint: "1 fica de fora: marcador privado", affects: ["a", "b"] })
        actions[1].run!()
        expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ scope: "group", hidden: false, group: { from: { id: "a", revision: 1 }, members: ["a", "b", "luz"] } }))
        expect(ids(send)).toEqual(["a", "b"])
        find("Selecionar grupo")!.run!()
        expect(select.mock.lastCall![0].map((t: View) => t.id)).toEqual(["a", "b", "luz"])
        // Pela luz, só o grupo muda.
        const light = open([items[2]], { items })
        expect(light.labels.slice(0, 2)).toEqual(["Mostrar grupo (2)", "Ocultar grupo (2)"])
        light.actions[0].run!()
        expect(light.send).toHaveBeenLastCalledWith(expect.objectContaining({ group: { from: { id: "luz", revision: 1 }, members: ["a", "b", "luz"] } }))
    })
    it("trata a camada Mestre à parte e avisa quem ficará visível", () => {
        const items = [token("a", { layer: "master" }), token("b", { layer: "master", hidden: true }), token("c")]
        const { find, send, actions } = open(items)
        expect(actions[0]).toMatchObject({ label: "Ocultar selecionados (1)", hint: "2 ficam de fora: na camada Mestre" })
        const out = find("Tirar da camada Mestre (2)")!.children!
        expect(out.map((a) => a.label)).not.toContain("Mestre")
        const creatures = out.find((a) => a.label === "Criaturas")!
        expect(creatures.hint).toBe("1 ficará visível aos jogadores")
        creatures.run!()
        expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "edit", patch: { layer: "creatures" } }))
        expect(ids(send)).toEqual(["a", "b"])
        expect(open([items[1]]).find("Tirar da camada Mestre (1)")!.children!.every((a) => !a.hint)).toBe(true)
    })
    it("não dá nenhum sinal de visibilidade ao jogador", () => {
        const { labels } = open([token("a")], { owner: false, sheet: [{ label: "Abrir ficha" }] })
        expect(labels).toEqual(["Enquadrar", "Abrir ficha"])
        expect(open([token("a", { canFrame: false })], { owner: false }).labels).toEqual([])
    })
    it("acima do limite do servidor desabilita com o motivo, sem dividir em lotes", () => {
        const { actions } = open(Array.from({ length: 101 }, (_, i) => token(`t${i}`)))
        expect(actions[0]).toMatchObject({ label: "Ocultar selecionados (101)", reason: "Até 100 tokens por vez. Reduza a seleção." })
        expect(actions[0].run).toBeUndefined()
    })
})
describe("edição da seleção", () => {
    it("mostra os dois destinos quando o bloqueio e o espelho estão misturados", () => {
        const { find, send } = open([token("a", { locked: true }), token("b", { flipX: true })])
        find("Bloquear todos")!.run!()
        expect(ids(send)).toEqual(["b"])
        find("Desbloquear todos")!.run!()
        expect(ids(send)).toEqual(["a"])
        find("Espelhar todos horizontalmente")!.run!()
        expect(ids(send)).toEqual(["a"])
        find("Desfazer todos os espelhamentos")!.run!()
        expect(ids(send)).toEqual(["b"])
        expect(open([token("a"), token("b")]).labels).toEqual(expect.arrayContaining(["Propriedades da seleção", "Bloquear", "Espelhar horizontalmente"]))
    })
    it("troca a camada na ordem do mapa e só de quem ainda não está nela", () => {
        const [low, high, there] = [token("baixo"), token("alto"), token("lá", { layer: "decoration" })]
        const { find, send } = open([high, there, low])
        const targets = find("Alterar camada")!.children!
        targets.find((a) => a.label === "Decoração")!.run!()
        expect(ids(send)).toEqual(["baixo", "alto"])
        const same = open([low]).find("Alterar camada")!.children!.find((a) => a.label === "Criaturas")!
        expect(same).toMatchObject({ reason: "Já está nesta camada" })
        expect(same.run).toBeUndefined()
        expect(targets.find((a) => a.label === "Mestre")!.hint).toBe("3 sairão da tela dos jogadores")
    })
})
it("projeta a visibilidade só nos alvos com a revisão pedida", () => {
    const board = { items: [token("a", { hidden: true }), token("b", { hidden: true, revision: 2 }), token("c", { hidden: true })] } as unknown as Board
    const next = pendingBoard(board, { action: "visibility", scope: "selection", hidden: false, targets: [{ id: "a", revision: 1 }, { id: "b", revision: 1 }] })!
    expect(next.items.map((t) => t.hidden)).toEqual([false, true, true])
    expect(next.items[2]).toBe(board.items[2])
})
it("reconhece a tecla de menu e Shift+F10", () => {
    const key = (init: object) => ({ defaultPrevented: false, isComposing: false, shiftKey: false, ...init }) as KeyboardEvent
    expect([key({ key: "ContextMenu" }), key({ key: "F10", shiftKey: true }), key({ key: "F10" })].map(isMenuKey)).toEqual([true, true, false])
})

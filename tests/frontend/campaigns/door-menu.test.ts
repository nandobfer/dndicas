import { describe, expect, it, vi } from "vitest"
import { doorActions, doorAt, doorChange, type DoorMenu } from "@/features/campaigns/barriers/door-menu"
import { projectBarriers } from "@/features/campaigns/server/barrier-scenes"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { corridor } from "../../backend/campaigns/barrier-fixture"

const size = 70
const hex = (n: number) => n.toString(16).padStart(24, "0")
function token(n: number, x: number, kind: "character" | "npc" = "character", canMove = true): View {
    const origin = kind === "npc" ? { kind, npcId: hex(90 + n), name: `NPC ${n}` } : { kind, characterId: hex(90 + n), name: `Herói ${n}` }
    return { ...newToken(origin, hex(n), 1, { x, y: 35 }, n), canMove, canFrame: false, color: "#fff" }
}
function setup(state: Partial<Graph["doors"][number]> = {}, enabled = true) {
    const g = corridor()
    g.enabled = enabled
    Object.assign(g.doors[0], state)
    return g
}
function menu(g: Graph, over: Partial<DoorMenu> & { owner: boolean }) {
    const view = projectBarriers(g, "carimbo", over.owner),
        send = vi.fn()
    const door = view.doors[0]
    const actions = doorActions({ door, view, items: [], selection: [], size, send, ...over })
    return { actions, send, door, labels: actions.map((a) => a.label) }
}

describe("doorChange", () => {
    it("abre, fecha, destranca e alterna o sigilo sem tocar no resto", () => {
        const g = setup()
        const id = g.doors[0].id,
            change = (state: Partial<Graph["doors"][number]>, c: Parameters<typeof doorChange>[2]) => {
                const s = setup(state)
                return doorChange(s, s.doors[0].id, c).doors[0]
            }
        expect(doorChange(g, id, "open").doors[0]).toMatchObject({ open: true, locked: false, secret: false })
        expect(change({ open: true }, "close").open).toBe(false)
        expect(change({ locked: true }, "unlock").locked).toBe(false)
        expect(doorChange(g, id, "secret").doors[0].secret).toBe(true)
        expect(change({ secret: true }, "secret").secret).toBe(false)
        expect(g.doors[0]).toMatchObject({ open: false, secret: false })
    })
    it("trancar também fecha a porta", () => {
        const g = setup({ open: true })
        expect(doorChange(g, g.doors[0].id, "lock").doors[0]).toMatchObject({ locked: true, open: false })
    })
})

describe("doorAt", () => {
    it("acha a porta só pelo ícone, no raio de 13 px de tela", () => {
        const view = projectBarriers(setup(), "", true)
        expect(doorAt(view.doors, { x: 105, y: 35 + 12 }, 1)?.id).toBe(view.doors[0].id)
        expect(doorAt(view.doors, { x: 105, y: 35 + 14 }, 1)).toBeUndefined()
        expect(doorAt(view.doors, { x: 105, y: 35 + 6 }, 2)?.id).toBe(view.doors[0].id)
    })
})

describe("menu do mestre", () => {
    it.each([
        [{}, ["Abrir", "Trancar", "Tornar secreta"]],
        [{ open: true }, ["Fechar", "Trancar", "Tornar secreta"]],
        [{ locked: true }, ["Destrancar", "Tornar secreta"]],
        [{ open: true, locked: true }, ["Fechar", "Destrancar", "Tornar secreta"]],
        [{ secret: true }, ["Abrir", "Trancar", "Revelar"]],
    ])("estado %o oferece %o", (state, expected) => {
        expect(menu(setup(state), { owner: true }).labels).toEqual(expected)
    })
    it("vale com a opção dos jogadores desmarcada e envia replace com o token selecionado como autoria", () => {
        const g = setup({ secret: true }, false)
        const chosen = token(7, 300)
        const { actions, send } = menu(g, { owner: true, selection: [chosen] })
        actions.find((a) => a.label === "Trancar")!.run!()
        const cmd = send.mock.calls[0][0]
        expect(cmd).toMatchObject({ action: "replace", stamp: "carimbo", as: chosen.id })
        expect(cmd.graph.doors[0]).toMatchObject({ locked: true, open: false, secret: true })
        expect(cmd.graph.enabled).toBe(false)
    })
    it.each([
        ["nenhum token", []],
        ["vários tokens", [token(1, 0), token(2, 0)]],
    ])("com %s selecionado não envia autoria (fica 'mestre')", (_, selection) => {
        const { actions, send } = menu(setup(), { owner: true, selection })
        actions[0].run!()
        expect(send.mock.calls[0][0]).not.toHaveProperty("as")
        expect(send.mock.calls[0][0].graph.doors[0].open).toBe(true)
    })
})

describe("menu do jogador", () => {
    it("só oferece Abrir ou Fechar e nunca trancar ou sigilo", () => {
        const near = token(1, 35)
        for (const state of [{}, { open: true }]) {
            const { actions, send, door } = menu(setup(state), { owner: false, items: [near] })
            expect(actions.map((a) => a.label)).toEqual([state.open ? "Fechar" : "Abrir"])
            actions[0].run!()
            expect(send).toHaveBeenCalledWith({
                action: "operate",
                stamp: "carimbo",
                door: door.id,
                revision: door.revision,
                token: { id: near.id, revision: 1 },
                open: !state.open,
            })
        }
    })
    it.each([
        ["Porta trancada", { locked: true }, [token(1, 35)]],
        ["Nenhum personagem seu pode operar a porta", {}, [token(1, 35, "character", false), { ...token(2, 35), kind: "image" as const }]],
        ["Nenhum personagem perto da porta", {}, [token(1, -400)]],
    ])("desabilita com o motivo \"%s\"", (reason, state, items) => {
        const { actions, send } = menu(setup(state), { owner: false, items })
        expect(actions).toEqual([{ label: "Abrir", reason }])
        expect(send).not.toHaveBeenCalled()
    })
    it("oferece submenu com o token selecionado primeiro quando vários alcançam a porta", () => {
        const a = token(1, 35),
            b = token(2, 40, "npc"),
            far = token(3, -400)
        const { actions, send } = menu(setup(), { owner: false, items: [a, b, far], selection: [b] })
        expect(actions).toHaveLength(1)
        expect(actions[0].run).toBeUndefined()
        expect(actions[0].children!.map((c) => c.label)).toEqual(["NPC 2", "Herói 1"])
        actions[0].children![1].run!()
        expect(send.mock.calls[0][0].token).toEqual({ id: a.id, revision: 1 })
    })
    it("segue o alcance calculado no servidor: token perto mas com parede no caminho não opera", () => {
        const a = token(1, 35),
            b = token(2, 40)
        const g = setup()
        const view = projectBarriers(g, "carimbo", false),
            send = vi.fn()
        const blocked = doorActions({ door: { ...view.doors[0], reach: [] }, view, items: [a, b], selection: [], size, send, owner: false })
        expect(blocked).toEqual([{ label: "Abrir", reason: "Nenhum personagem perto da porta" }])
        const one = doorActions({ door: { ...view.doors[0], reach: [b.id] }, view, items: [a, b], selection: [], size, send, owner: false })
        expect(one).toHaveLength(1)
        one[0].run!()
        expect(send.mock.calls[0][0].token.id).toBe(b.id)
    })
    it("em Ver como os itens ficam desabilitados com o motivo", () => {
        const { actions } = menu(setup(), { owner: false, observing: true, items: [token(1, 35)] })
        expect(actions).toEqual([{ label: "Abrir", reason: "Indisponível em Ver como" }])
    })
    it("com a opção desmarcada o jogador não recebe a porta e não há menu", () => {
        expect(projectBarriers(setup({}, false), "", false).doors).toEqual([])
    })
})

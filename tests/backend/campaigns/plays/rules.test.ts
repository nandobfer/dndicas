import { describe, expect, it } from "vitest"
import { EMPTY_QUEUE, enqueue, preview, queueOf, readQueue, refuse, settle, type Pending } from "@/features/campaigns/play/queue"
import { applyPlay, emptyPlay, isFresh, nextScene, renew, revisionOf, sameScript } from "@/features/campaigns/play/rules"
import type { PlayCommand, PlayState } from "@/features/campaigns/play/types"
import { emptyBlock } from "@/features/campaigns/session-prep/types"

const run = (commands: PlayCommand[], start: PlayState = emptyPlay()) => commands.reduce((state, command, i) => applyPlay(state, command, i + 1), start)
const goTo = (sceneId: string | null, revision = 0, sceneRevision: number | null = null): PlayCommand => ({ type: "current", sceneId, revision, sceneRevision })
const mark = (sceneId: string, value: "done" | "postponed" | "skipped" | null, revision = 0, currentRevision: number | null = null): PlayCommand => ({ type: "scene", sceneId, mark: value, revision, currentRevision })
const item = (operation: string, command: PlayCommand, at = 1): Pending => ({ operation, playId: "p", at, command })

describe("regras da partida", () => {
    it("conduz as cenas em qualquer ordem e retoma a adiada", () => {
        const state = run([goTo("c"), mark("c", "done"), goTo("a"), mark("a", "postponed")])
        expect(state.current.sceneId).toBeNull()
        expect([state.scenes.c!.mark, state.scenes.a!.mark]).toEqual(["done", "postponed"])
        const again = applyPlay(state, goTo("a"), 9)
        expect(again.current.sceneId).toBe("a")
        expect(again.scenes.a).toMatchObject({ mark: null, revision: 2 })
        expect(again.scenes.c).toEqual(state.scenes.c)
    })

    it("marcar outra cena não tira a que está em jogo, e desfazer a marca não põe nada em jogo", () => {
        const state = run([goTo("a"), mark("b", "skipped")])
        expect(state.current.sceneId).toBe("a")
        expect(run([mark("b", null)], state)).toMatchObject({ current: { sceneId: "a" }, scenes: { b: { mark: null } } })
    })

    it("sugere a próxima sem marca, voltando ao começo quando não há depois", () => {
        const order = ["a", "b", "c"]
        expect(nextScene(emptyPlay(), order)).toBe("a")
        expect(nextScene(run([goTo("b")]), order)).toBe("c")
        expect(nextScene(run([mark("a", "done"), mark("b", "skipped")]), order)).toBe("c")
        expect(nextScene(run([mark("b", "done"), mark("c", "done")]), order)).toBe("a")
        expect(nextScene(run(order.map((id) => mark(id, "done"))), order)).toBeNull()
    })

    it("cada item tem a sua revisão: mexer num não envelhece o outro", () => {
        const state = run([mark("a", "done"), { type: "clue", blockId: "p", found: true, sceneId: "a", revision: 0 }, { type: "note-add", id: "n", kind: "fact", text: "x", sceneId: null }])
        expect(isFresh(state, mark("b", "done", 0))).toBe(true)
        expect(isFresh(state, mark("a", "skipped", 0))).toBe(false)
        expect(revisionOf(state, { type: "note-remove", id: "n", revision: 9 })).toBe(1)
        expect(renew(state, mark("a", "skipped", 0))).toEqual(mark("a", "skipped", 1))
        expect(renew(state, { type: "note-edit", id: "sumiu", kind: "note", text: "y", revision: 1 })).toBeNull()
    })

    it("um comando que muda dois itens confere os dois, e só quando há algo a perder", () => {
        const done = run([mark("a", "done")])
        // Pôr em jogo sem ter visto a marca não a apaga; tendo visto, é retomar.
        expect(isFresh(done, goTo("a"))).toBe(false)
        expect(isFresh(done, goTo("a", 0, 1))).toBe(true)
        expect(renew(done, goTo("a"))).toEqual(goTo("a", 0, 1))
        expect(isFresh(applyPlay(done, mark("a", null, 1), 2), goTo("a"))).toBe(true)
        // Marcar sem saber que a cena entrou em jogo não a encerra.
        const playing = run([goTo("a")])
        expect(isFresh(playing, mark("a", "done"))).toBe(false)
        expect(renew(playing, mark("a", "done"))).toEqual(mark("a", "done", 0, 1))
        expect(isFresh(playing, mark("b", "done"))).toBe(true)
        expect(isFresh(playing, mark("a", null))).toBe(true)
    })

    it("o roteiro mudou só quando muda o que o mestre lê", () => {
        const scene = { id: "s", title: "Portão", summary: "", involved: [] }
        const block = { id: "b", sceneId: "s", order: 0, removed: false, content: { ...emptyBlock("aloud"), text: "Runas." } }
        const script = { summary: "O grupo desce.", scenes: [scene], blocks: [block] }
        expect(sameScript(script, { ...script, scenes: [{ ...scene }], blocks: [{ ...block, order: 7 }, { ...block, id: "x", removed: true }] })).toBe(true)
        expect(sameScript(script, { ...script, blocks: [{ ...block, content: { ...block.content, text: "Runas apagadas." } }] })).toBe(false)
        expect(sameScript(script, { ...script, scenes: [scene, { ...scene, id: "t" }] })).toBe(false)
        expect(sameScript(script, { ...script, summary: "O grupo sobe." })).toBe(false)
        expect(sameScript({ summary: "", scenes: [], blocks: [] }, { summary: "", scenes: [], blocks: [] })).toBe(true)
    })
})

describe("fila do que ainda não foi salvo", () => {
    it("mostra tudo na ordem, com a revisão que cada comando vai encontrar", () => {
        let queue = EMPTY_QUEUE
        const push = (operation: string, command: PlayCommand) => {
            expect(isFresh(preview(emptyPlay(), queue), command)).toBe(true)
            queue = enqueue(queue, item(operation, command))
        }
        push("1", goTo("a"))
        push("2", mark("a", "done", 0, 1))
        push("3", goTo("b", 2))
        push("4", goTo("a", 3, 1))
        expect(preview(emptyPlay(), queue)).toMatchObject({ current: { sceneId: "a", revision: 4 }, scenes: { a: { mark: null, revision: 2 } } })
        // O servidor confirma o primeiro: o que falta continua valendo sobre o estado salvo.
        expect(preview(run([goTo("a")]), settle(queue, "1"))).toMatchObject({ current: { sceneId: "a", revision: 4 } })
    })

    it("o recusado sai da frente e espera a escolha, sem perder o texto", () => {
        const note: PlayCommand = { type: "note-edit", id: "n", kind: "fact", text: "Aliança com os anões", revision: 1 }
        const queue = refuse(enqueue(enqueue(EMPTY_QUEUE, item("1", note)), item("2", mark("a", "done"))), "1", "Mudou")
        expect(queue).toEqual({ pending: [item("2", mark("a", "done"))], refused: [{ ...item("1", note), reason: "Mudou" }] })
        expect(settle(queue, "1").refused).toEqual([])
    })

    it("o que o servidor já aplicou não conta de novo enquanto a confirmação não chega", () => {
        const queue = enqueue(EMPTY_QUEUE, item("1", goTo("a")))
        const saved = run([goTo("a")])
        expect(preview(saved, queue)).toEqual(saved)
    })

    it("os comandos seguintes do mesmo item esperam com o recusado, sem levar os outros", () => {
        const queue = [item("1", mark("a", "done")), item("2", mark("b", "done")), item("3", mark("a", null, 1))].reduce(enqueue, EMPTY_QUEUE)
        const next = refuse(queue, "1", "Mudou")
        expect(next.pending.map((row) => row.operation)).toEqual(["2"])
        expect(next.refused.map((row) => row.operation)).toEqual(["1", "3"])
        expect(refuse(next, "sumiu", "Mudou")).toBe(next)
    })

    it("o que dependia do recusado em outro item também espera, até o fim da corrente", () => {
        // Marcar "a" foi recusado; pôr em jogo tirava essa marca, e encerrar "b" partia da cena em jogo seguinte.
        const queue = [item("1", mark("a", "done")), item("2", goTo("a", 0, 1)), item("3", mark("c", "done")), item("4", goTo("b", 1)), item("5", mark("b", "done", 0, 2))].reduce(enqueue, EMPTY_QUEUE)
        const next = refuse(queue, "1", "Mudou")
        expect(next.pending.map((row) => row.operation)).toEqual(["3"])
        expect(next.refused.map((row) => row.operation)).toEqual(["1", "2", "4", "5"])
    })

    it("a fila guarda mais de uma partida sem misturar", () => {
        const other = { ...item("2", mark("a", "skipped")), playId: "q" }
        const queue = enqueue(enqueue(EMPTY_QUEUE, item("1", mark("a", "done"))), other)
        expect(queueOf(queue, "q").pending).toEqual([other])
        expect(refuse(queue, "1", "Mudou").pending).toEqual([other])
    })

    it("volta do navegador e ignora o que não entende", () => {
        const queue = enqueue(EMPTY_QUEUE, item("1", mark("a", "done")))
        expect(readQueue(JSON.stringify(queue))).toEqual(queue)
        for (const raw of [null, "", "{", "[]", '{"pending":[1],"refused":[]}']) expect(readQueue(raw)).toEqual(EMPTY_QUEUE)
    })
})

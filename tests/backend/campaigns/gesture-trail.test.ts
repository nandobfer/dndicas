import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { advance, type Trail } from "@/features/campaigns/server/realtime/gestures"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"

type Point = { x: number; y: number }
const at = (...xs: number[]) => xs.map((x) => ({ x, y: 0 }))
/** Parede em x = 100: passam os pontos antes dela, a partir da origem informada. */
const wall = vi.fn((path: Point[], _start: Point) => {
    const i = path.findIndex((p) => p.x >= 100)
    return i < 0 ? path.length : i
})

it("recusa a ponta validada em outro contexto (alvos, revisões ou barreiras) e revalida da origem", () => {
    const gesture: { trail?: Trail } = {}
    expect(advance(gesture, { from: 0, sent: at(10, 20), delta: { x: 20, y: 0 }, context: "rev1" }, wall)).toEqual({ blocked: false })
    expect(gesture.trail).toMatchObject({ count: 2, tip: { x: 20, y: 0 } })
    // A revisão do token mudou entre dois quadros: o trecho incremental não pode partir da ponta antiga.
    wall.mockClear()
    expect(advance(gesture, { from: 2, sent: at(30), delta: { x: 30, y: 0 }, context: "rev2" }, wall)).toEqual({ blocked: true })
    expect(wall).not.toHaveBeenCalled()
    expect(gesture.trail).toMatchObject({ count: 0, tip: { x: 0, y: 0 } })
    // O cliente reenvia o caminho inteiro, validado desde a origem no contexto novo.
    expect(advance(gesture, { from: 0, sent: at(10, 20, 30), delta: { x: 30, y: 0 }, context: "rev2" }, wall)).toEqual({
        blocked: false,
    })
    expect(wall).toHaveBeenLastCalledWith(at(10, 20, 30, 30), { x: 0, y: 0 })
    expect(gesture.trail).toMatchObject({ count: 3 })
})

it("cliente e sala seguem a mesma trajetória com dois quadros em trânsito e colisão só no encaixe", () => {
    const room = new TableSession({ id: "c", me: { userId: "p" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    const sent: { type: string; sequence: number; from?: number; cut?: number; value: { path: Point[]; position: Point } }[] = []
    room.provider = { sendStateless: (s: string) => sent.push(JSON.parse(s)) } as never
    room.ready = true
    const answers: object[] = []
    room.movement = (delta, count, obstructed) => answers.push({ delta, count, obstructed })
    const receive = (data: object) => room.receive({ session: "g", ...data } as Parameters<TableSession["receive"]>[0])
    // A sala, com o mesmo `advance` usado em `room.ts`.
    const gesture: { trail?: Trail } = {}
    const serve = (frame: (typeof sent)[number]) => {
        const verdict = advance(
            gesture,
            { from: frame.from ?? 0, sent: frame.value.path, delta: frame.value.position, context: "c", cut: frame.cut },
            wall,
        )
        if (!verdict) return
        const { count, tip } = gesture.trail!
        return verdict.blocked
            ? { type: "obstructed", sequence: frame.sequence, count, delta: count ? tip : undefined }
            : { type: "allowed", sequence: frame.sequence, count, delta: frame.value.position }
    }
    const cmd = (path: Point[], x: number) => ({
        action: "move" as const,
        free: true,
        stamp: "s",
        position: { x, y: 0 },
        targets: [{ id: "a", revision: 1 }],
        path,
    })
    const frame = (path: Point[], x: number) => {
        room.update(cmd(path, x))
        room.gesture!.last = 0
        room.tick()
        return sent.at(-1)!
    }
    room.update(cmd(at(10), 10))
    receive({ type: "reserved", requestId: room.gesture!.requestId })
    receive(serve(sent.at(-1)!)!)
    expect(answers.at(-1)).toMatchObject({ count: 1, obstructed: false })
    // Quadro A: o ponto bruto 95 é válido, mas o encaixe (105) bate na parede.
    const a = frame(at(10, 20, 95), 105)
    // Quadro B sai antes de a recusa de A chegar: o encaixe dele (90) seria válido.
    const b = frame(at(10, 20, 95, 90), 90)
    const replyA = serve(a)!,
        replyB = serve(b)
    expect(replyA).toMatchObject({ type: "obstructed", count: 3, delta: { x: 95, y: 0 } })
    // B pertence à trajetória que o cliente vai cortar: a sala não avança por ele.
    expect(replyB).toBeUndefined()
    expect(gesture.trail).toMatchObject({ count: 3, tip: { x: 95, y: 0 } })
    receive(replyA)
    expect(answers.at(-1)).toMatchObject({ count: 3, obstructed: true })
    // O cliente cortou no ponto aceito e desvia: a sala confirma a partir da mesma ponta.
    const c = frame(at(10, 20, 95, 50), 50)
    expect(c).toMatchObject({ from: 3, cut: 1, value: { path: at(50) } })
    const replyC = serve(c)!
    expect(replyC).toMatchObject({ type: "allowed", count: 4 })
    receive(replyC)
    expect(answers.at(-1)).toMatchObject({ count: 4, obstructed: false })
    const d = frame(at(10, 20, 95, 50, 40), 40)
    expect(serve(d)).toMatchObject({ type: "allowed", count: 5 })
})

import { z } from "zod"
import { move, point } from "../../tokens/schema"
import { frame } from "../../tools/schema"
import { intent } from "../../dice/schema"
import { request, linked } from "../../combat/schema"

const common = { session: z.uuid(), sequence: z.int().positive() }
/** Token selecionado por quem age. Só indica a autoria; o nome sai do servidor. */
const as = z
    .string()
    .regex(/^[a-f\d]{24}$/)
    .optional()
export const packet = z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("cursor"), point: point.nullable(), as }),
    z.strictObject({
        type: z.literal("observe"),
        member: z
            .string()
            .regex(/^[a-f\d]{24}$/)
            .optional(),
    }),
    request.extend({ type: z.literal("combat") }),
    linked.extend({ type: z.literal("sheet-roll") }),
    z.strictObject({ type: z.literal("combat-watch") }),
    z.strictObject({ type: z.literal("dice-roll"), ...intent.shape }),
    z.strictObject({ type: z.literal("reserve"), requestId: z.uuid(), order: z.int().positive(), as }),
    z.strictObject({
        type: z.literal("frame"),
        ...common,
        /** Índice absoluto do primeiro ponto de `value.path`: o cliente reenvia só o trecho ainda não confirmado. */
        from: z.int().min(0).max(900).optional(),
        value: z.union([move, frame]),
    }),
    z.strictObject({ type: z.literal("cancel"), ...common }),
    z.strictObject({
        type: z.literal("command"),
        operation: z.uuid(),
        kind: z.enum(["tokens", "drawings", "group", "barriers", "vision", "exploration"]),
        cmd: z.unknown(),
        finish: z.strictObject(common).optional(),
    }),
])
export const RETENTION = 30000
type Point = z.infer<typeof point>
/** Cadeia já validada do gesto: quantos pontos do caminho passaram e o último deles. */
export type Trail = { count: number; tip: Point }
const MAX_PATH = 900
const same = (a: Point | undefined, b: Point) => !!a && a.x === b.x && a.y === b.y
/**
 * Valida só o trecho novo do caminho, a partir do último ponto aceito (`tip`).
 * `sent` começa no índice absoluto `from`; o trecho já validado que ainda vem
 * no pacote (resposta em trânsito) é descartado depois de conferir a emenda.
 * `check` devolve quantos pontos de `path` passam partindo de `start`.
 * Sem retorno: quadro de um caminho que o servidor ainda não conhece (ignorar).
 */
export function advance(
    gesture: { trail?: Trail },
    from: number,
    sent: Point[],
    delta: Point,
    check: (path: Point[], start: Point) => number,
): { blocked: boolean } | undefined {
    let trail = (gesture.trail ??= { count: 0, tip: { x: 0, y: 0 } })
    if (from > trail.count) return
    const end = from + sent.length
    if (end > MAX_PATH) return { blocked: true }
    const seam = trail.count && (end < trail.count || (from < trail.count && !same(sent[trail.count - 1 - from], trail.tip)))
    if (seam) {
        // O caminho completo (cliente antigo ou recuperação) recomeça da origem.
        if (from) return { blocked: true }
        trail = gesture.trail = { count: 0, tip: { x: 0, y: 0 } }
    }
    const fresh = sent.slice(trail.count - from),
        steps = [...fresh, delta]
    const passed = check(steps, trail.tip),
        valid = Math.min(passed, fresh.length)
    if (valid) {
        trail.count += valid
        trail.tip = fresh[valid - 1]
    }
    return { blocked: passed < steps.length }
}
export class Gestures {
    attempts = new Map<string, { session: string; until: number }>()
    orders = new Map<string, number>()
    rates = new Map<string, { since: number; count: number }>()
    allowed(member: string, now = Date.now()) {
        let rate = this.rates.get(member)
        if (!rate || now - rate.since >= 1000) {
            rate = { since: now, count: 0 }
            this.rates.set(member, rate)
        }
        return ++rate.count <= 120
    }
    current = new Map<
        string,
        {
            connection: string
            session: string
            seq: number
            last: number
            until: number
            cancelled: boolean
            name?: string
            trail?: Trail
        }
    >()
    reserve(member: string, connection: string, id: string, order: number, now = Date.now(), name?: string) {
        for (const [k, v] of this.attempts) if (v.until <= now) this.attempts.delete(k)
        const key = connection + ":" + id,
            old = this.attempts.get(key)
        if (old) return old.session
        if (order <= (this.orders.get(connection) ?? 0) || this.attempts.size >= 4096) return
        const session = crypto.randomUUID(),
            prev = this.current.get(member)
        this.attempts.set(key, { session, until: now + RETENTION })
        this.orders.set(connection, order)
        this.current.set(member, { connection, session, seq: 0, last: prev?.last ?? -Infinity, until: now + 1500, cancelled: false, name })
        return session
    }
    accept(member: string, connection: string, session: string, seq: number, cancel: boolean, now = Date.now()) {
        const g = this.current.get(member)
        if (!g || g.connection !== connection || g.session !== session || seq <= g.seq || g.cancelled || now >= g.until) return false
        g.seq = seq
        if (!cancel && now - g.last < 40) return false
        g.cancelled = cancel
        g.until = now + 1500
        if (!cancel) g.last = now
        return true
    }
}

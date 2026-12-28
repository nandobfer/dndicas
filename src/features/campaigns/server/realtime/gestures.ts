import { z } from "zod"
import { move, point, transform } from "../../tokens/schema"
import { frame } from "../../tools/schema"
import { intent } from "../../dice/schema"
import { request, linked } from "../../combat/schema"
import { playbackRequest } from "../../maps/playback"
import { soundRequest } from "../../sound/schema"
import { checkCancel, checkDismiss, checkInitiative, checkOpen, checkRoll } from "../../checks/schema"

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
    /** `requestId` volta só na resposta a este pedido: distingue a confirmação de uma atualização espontânea. */
    z.strictObject({ type: z.literal("combat-watch"), requestId: z.uuid().optional() }),
    z.strictObject({ type: z.literal("dice-roll"), ...intent.shape }),
    z.strictObject({ type: z.literal("check-open"), ...checkOpen.shape }),
    z.strictObject({ type: z.literal("check-initiative"), ...checkInitiative.shape }),
    z.strictObject({ type: z.literal("check-cancel"), ...checkCancel.shape }),
    z.strictObject({ type: z.literal("check-roll"), ...checkRoll.shape }),
    z.strictObject({ type: z.literal("check-dismiss"), ...checkDismiss.shape }),
    soundRequest.extend({ type: z.literal("sound") }),
    playbackRequest.extend({ type: z.literal("playback") }),
    z.strictObject({ type: z.literal("reserve"), requestId: z.uuid(), order: z.int().positive(), as }),
    z.strictObject({
        type: z.literal("frame"),
        ...common,
        /** Índice absoluto do primeiro ponto de `value.path`: o cliente reenvia só o trecho ainda não confirmado. */
        from: z.int().min(0).max(900).optional(),
        /** Recusas que o cliente já aplicou: quadro de uma contagem menor é da trajetória cortada. */
        cut: z.int().min(0).max(1_000_000).optional(),
        value: z.union([move, transform, frame]),
    }),
    z.strictObject({ type: z.literal("cancel"), ...common }),
    /** Só para a medição: comandos sem resposta que o navegador desistiu de conferir. */
    z.strictObject({ type: z.literal("lost"), count: z.int().min(1).max(100) }),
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
/**
 * Cadeia já validada do gesto: quantos pontos do caminho passaram e o último deles.
 * `path` guarda esses pontos: se uma parede mudar no meio do arraste, o caminho é conferido de novo.
 * `cuts` conta as recusas enviadas (a trajetória cortada) e `context` identifica alvos,
 * revisões, barreiras e grade em que a ponta foi validada.
 */
export type Trail = { count: number; tip: Point; path: Point[]; cuts: number; context?: string }
const MAX_PATH = 900
const same = (a: Point | undefined, b: Point) => !!a && a.x === b.x && a.y === b.y
const origin = () => ({ x: 0, y: 0 })
function trailOf(gesture: { trail?: Trail }) {
    return (gesture.trail ??= { count: 0, tip: origin(), path: [], cuts: 0 })
}
/** Quadro enviado antes de o cliente aplicar a última recusa: pertence à trajetória cortada. */
export function staleCut(gesture: { trail?: Trail }, cut?: number) {
    return cut !== undefined && cut !== trailOf(gesture).cuts
}
/** Toda recusa corta a trajetória: o cliente passa a enviar a contagem seguinte. */
export function cutTrail(gesture: { trail?: Trail }) {
    trailOf(gesture).cuts++
}
/**
 * Valida só o trecho novo do caminho, a partir do último ponto aceito (`tip`).
 * `sent` começa no índice absoluto `from`; o trecho já validado que ainda vem
 * no pacote (resposta em trânsito) é descartado depois de conferir a emenda.
 * `check` devolve quantos pontos de `path` passam partindo de `start`.
 * Se o contexto da colisão mudou, a ponta anterior não vale: só o caminho inteiro é aceito.
 * Sem retorno: quadro de um caminho que o servidor ainda não conhece ou de uma trajetória cortada (ignorar).
 */
export function advance(
    gesture: { trail?: Trail },
    frame: { from: number; sent: Point[]; delta: Point; context: string; cut?: number },
    check: (path: Point[], start: Point) => number,
): { blocked: boolean } | undefined {
    const { from, sent, delta, context } = frame,
        trail = trailOf(gesture)
    if (staleCut(gesture, frame.cut)) return
    const refuse = () => {
        cutTrail(gesture)
        return { blocked: true }
    }
    if (trail.context !== context) {
        Object.assign(trail, { count: 0, tip: origin(), path: [], context })
        if (from) return refuse()
    }
    if (from > trail.count) return
    const end = from + sent.length
    if (end > MAX_PATH) return refuse()
    const seam = trail.count && (end < trail.count || (from < trail.count && !same(sent[trail.count - 1 - from], trail.tip)))
    if (seam) {
        // O caminho completo (cliente antigo ou recuperação) recomeça da origem.
        if (from) return refuse()
        Object.assign(trail, { count: 0, tip: origin(), path: [] })
    }
    const fresh = sent.slice(trail.count - from),
        steps = [...fresh, delta]
    const passed = check(steps, trail.tip),
        valid = Math.min(passed, fresh.length)
    if (valid) {
        trail.count += valid
        trail.tip = fresh[valid - 1]
        trail.path.push(...fresh.slice(0, valid))
    }
    return passed < steps.length ? refuse() : { blocked: false }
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

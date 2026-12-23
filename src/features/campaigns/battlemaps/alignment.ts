import { append } from "./geometry"
import { removeElement } from "../barriers/graph"
import { at, length, diff, span, wallsOf } from "../barriers/geometry"
import type { Segment } from "../barriers/schema"
import { isOpen } from "./environment"
import type { Content, Draft, Issue, analysis } from "./schema"
import type { z } from "zod"

export function fingerprint(s: Segment) {
    return [s.a, s.b]
        .map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)
        .sort()
        .join(":")
}
const error = (s: Segment, t: Segment) => Math.max(length(diff(s.a, t.a)), length(diff(s.b, t.b)))
const flip = (s: Segment) => ({ a: s.b, b: s.a })
export function compare(d: Draft, detected: z.infer<typeof analysis>, contrast: (s: Segment) => boolean) {
    const { graph: g, rejected } = d.current,
        lines = wallsOf(g),
        issues: Issue[] = [],
        matched = new Set<string>(),
        seen = new Set<string>()
    const point = ([x, y]: number[]) => ({ x: (x * d.width) / 1000, y: (y * d.height) / 1000 })
    const warn = (s: Segment, message: string, key: string) => issues.push({ ...s, key, message })
    if (detected.grid) warn({ a: point([0, 0]), b: point([1000, 1000]) }, "Possível grade impressa. Confira a escala.", "grid")
    for (const w of detected.walls) {
        const s = { a: point(w.a), b: point(w.b) },
            key = fingerprint(s)
        if (seen.has(key) || rejected.includes(key) || length(diff(s.a, s.b)) < 0.1 * d.grid.size) continue
        seen.add(key)
        let target = "",
            distance = Infinity,
            reversed = false
        for (const [id, t] of lines) {
            const a = error(s, t),
                b = error(s, flip(t))
            if (Math.min(a, b) < distance) {
                distance = Math.min(a, b)
                target = id
                reversed = b < a
            }
        }
        const doors = w.doors.map(([a, b]): [number, number] => [a / 1000, b / 1000]).sort((a, b) => a[0] - b[0])
        if (doors.some(([a, b], i) => a >= b || (i > 0 && a < doors[i - 1][1]))) throw Error("Vãos inválidos")
        const extra = distance > 2 * d.grid.size || matched.has(target)
        const existing = g.doors.filter((o) => o.wall === target)
        if (!extra) matched.add(target)
        const mismatch =
            !extra &&
            (existing.length !== doors.length ||
                existing.some(
                    (o) =>
                        !doors.some(
                            ([a, b]) =>
                                error(span(lines.get(target)!, o), { a: at(s, reversed ? b : a), b: at(s, reversed ? a : b) }) <=
                                0.1 * d.grid.size,
                        ),
                ))
        const message = extra
            ? "Possível parede nova"
            : mismatch
              ? "Confira posição e largura dos vãos"
              : distance > 0.25 * d.grid.size
                ? `Desvio de ${(distance / d.grid.size).toFixed(2)} célula(s)`
                : w.uncertain || !contrast(s)
                  ? "Trecho incerto ou de baixo contraste"
                  : ""
        if (message) issues.push({ ...s, key, doors, message: message + ` · ${doors.length} porta(s)`, target: extra ? undefined : target })
    }
    for (const [id, s] of lines) if (!matched.has(id)) warn(s, "Parede sem correspondência visual.", id)
    // Em terreno aberto, não haver parede é o resultado esperado.
    if (!detected.walls.length && !lines.size && !isOpen(d.current.plan?.environment))
        warn({ a: point([0, 0]), b: point([1000, 1000]) }, "Nenhuma parede identificada. Confira manualmente.", "empty")
    return issues
}
/** Projeta os vãos no eixo anterior, inclusive quando a sugestão inverte ou encurta a parede. */
export function matchDoors(c: Content, i: Issue) {
    const prior = c.graph.doors.filter((o) => o.wall === i.target)
    const old = i.target && wallsOf(c.graph).get(i.target)
    const candidates = (i.doors ?? []).map(([start, end]) => {
        if (!old) return []
        const axis = diff(old.b, old.a)
        const project = (t: number) => {
            const p = diff(at(i, t), old.a)
            return (axis.x * p.x + axis.y * p.y) / (axis.x ** 2 + axis.y ** 2)
        }
        const [a, b] = [project(start), project(end)].sort((x, y) => x - y)
        return prior.filter((o) => Math.min(b, o.end) - Math.max(a, o.start) + 1e-9 >= 0.5 * Math.max(b - a, o.end - o.start))
    })
    const matches = candidates.map((list) =>
        list.length === 1 && candidates.filter((others) => others.includes(list[0])).length === 1 ? list[0] : undefined,
    )
    const removed = prior
        .filter((o) => !matches.includes(o))
        .map((o) => {
            const flags = [o.secret && "secreta", o.locked && "trancada", o.open ? "aberta" : "fechada"].filter(Boolean)
            return `Porta ${c.graph.doors.indexOf(o) + 1} (${flags.join(", ")})`
        })
    return { matches, removed }
}
export function decide(c: Content, i: Issue, accept: boolean) {
    const g = structuredClone(c.graph)
    if (accept && i.doors) {
        const { matches } = matchDoors(c, i)
        if (i.target) removeElement(g, i.target)
        append(g, i, i.doors)
        for (const [n, match] of matches.entries())
            if (match) {
                const { secret, locked, open } = match
                Object.assign(g.doors[g.doors.length - i.doors.length + n], { secret, locked, open })
            }
    }
    return { ...c, graph: g, resolved: [...c.resolved, i.key] }
}

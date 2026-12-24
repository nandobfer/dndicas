import { append } from "./geometry"
import { removeElement } from "../barriers/graph"
import { at, length, diff, projectPointToSegment, span, wallsOf } from "../barriers/geometry"
import type { Segment } from "../barriers/schema"
import { gridToWorld } from "../maps/geometry"
import { contours } from "./contours"
import { isOpen } from "./environment"
import { isFree } from "./plan-v2"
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
const SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9]
/**
 * Contornos livres (DND-158): a IA quebra uma curva em trechos diferentes dos nossos, então o que conta é a distância ao longo do
 * contorno, e não a ponta de cada parede. Trechos seguidos com o mesmo problema viram uma pendência só.
 */
function compareContour(d: Draft, detected: z.infer<typeof analysis>, contrast: (s: Segment) => boolean) {
    const { graph: g, rejected } = d.current,
        size = d.grid.size,
        lines = wallsOf(g),
        issues: Issue[] = []
    const point = ([x, y]: number[]) => ({ x: (x * d.width) / 1000, y: (y * d.height) / 1000 })
    const seen = detected.walls.map((w) => ({ ...w, a: point(w.a), b: point(w.b) })).filter((s) => length(diff(s.a, s.b)) >= 0.1 * size)
    const away = (p: Segment["a"], list: Iterable<Segment>) => {
        let best = Infinity
        for (const s of list) best = Math.min(best, projectPointToSegment(p, s).distance)
        return best / size
    }
    const mean = (s: Segment, list: Segment[]) => SAMPLES.reduce((sum, t) => sum + away(at(s, t), list), 0) / SAMPLES.length
    const push = (issue: Issue) => !rejected.includes(issue.key) && !issues.some((i) => i.key === issue.key) && issues.push(issue)
    if (detected.grid) push({ a: point([0, 0]), b: point([1000, 1000]), key: "grid", message: "Possível grade impressa. Confira a escala." })

    const walls = [...lines.values()],
        gaps: (Segment & { door: boolean; found: Segment[] })[] = g.doors.filter((o) => !o.secret).map((o) => ({ ...span(lines.get(o.wall)!, o), door: true, found: [] })),
        doors = g.doors.map((o) => span(lines.get(o.wall)!, o))
    // Bocas e passagens não têm porta no grafo: valem os vãos da planta que o mestre não fechou depois.
    if (isFree(d.current.plan))
        for (const { a, b, access } of contours(d.current.plan, d.settings.columns, d.settings.rows).portals) {
            const s = { a: gridToWorld(d.grid, a), b: gridToWorld(d.grid, b) }
            if (["mouth", "passage"].includes(d.current.plan.accesses[access]!.kind) && away(at(s, 0.5), walls) >= 0.4) gaps.push({ ...s, door: false, found: [] })
        }
    /** Parede que a arte mostra fechada: cada trecho visto, sem os vãos dele. */
    const closed: Segment[] = []
    for (const s of seen) {
        const vents = s.doors.map(([a, b]): [number, number] => [a / 1000, b / 1000]).sort((a, b) => a[0] - b[0])
        if (vents.some(([a, b], i) => a >= b || (i > 0 && a < vents[i - 1][1]))) throw Error("Vãos inválidos")
        const segment = { a: s.a, b: s.b },
            key = fingerprint(segment)
        for (const [i, [a, b]] of vents.entries()) {
            const vent = { a: at(segment, a), b: at(segment, b) },
                near = gaps.map((gap) => ({ gap, far: projectPointToSegment(at(vent, 0.5), gap).distance / size })).sort((p, q) => p.far - q.far)[0]
            closed.push({ a: at(segment, i ? vents[i - 1]![1] : 0), b: vent.a })
            if (near && near.far <= 1) near.gap.found.push(vent)
        }
        closed.push({ a: at(segment, vents.at(-1)?.[1] ?? 0), b: segment.b })
        if (mean(segment, walls) > 1) push({ ...segment, key, doors: vents, message: `Possível parede nova · ${vents.length} porta(s)` })
        else if (vents.some(([a, b]) => { const p = at(segment, (a + b) / 2); return away(p, walls) < 0.5 && away(p, [...doors, ...gaps]) > 1 })) push({ ...segment, key, message: "Confira posição e largura dos vãos" })
    }
    // O sentido inverso: cada vão esperado precisa aparecer na arte, no lugar e com a largura dele.
    for (const { a, b, door, found } of gaps) {
        const s = { a, b },
            v = diff(b, a),
            wide = length(v),
            along = (p: Segment["a"]) => ((p.x - a.x) * v.x + (p.y - a.y) * v.y) / wide
        /** Parede no meio do vão: duas frestas nas pontas não são a passagem inteira. */
        const split = closed.some((row) => {
            const [from, to] = [along(row.a), along(row.b)].sort((p, q) => p - q) as [number, number]
            return to - from > 0.1 * size && from > 0 && to < wide && away(at(row, 0.5), [s]) < 0.5
        })
        if (!found.length) {
            // Sem parede nenhuma por perto, quem avisa é o contorno. Uma boca só some se a arte fechou o vão.
            const shut = [0.25, 0.5, 0.75].every((t) => away(at(s, t), closed) < 0.5)
            if (shut || (door && away(at(s, 0.5), seen) <= 1)) push({ ...s, key: `gap:${fingerprint(s)}`, message: door ? "Porta da planta sem vão na arte. Confira a imagem" : "Passagem da planta fechada na arte. Confira a imagem" })
            else if (split) push({ ...s, key: `gap:${fingerprint(s)}`, message: "Confira posição e largura dos vãos" })
            continue
        }
        const spans = found.map((vent) => [along(vent.a), along(vent.b)].sort((p, q) => p - q) as [number, number]).sort((p, q) => p[0] - q[0])
        /** Só o que passa pelo vão conta como abertura. Numa curva, ele pode vir partido em pedaços que se tocam; com um intervalo entre eles, ninguém viu o meio aberto. */
        const inside = spans.filter(([from, to]) => to > 0 && from < wide)
        let reached = inside[0]?.[0] ?? 0,
            open = 0,
            apart = !inside.length
        for (const [from, to] of inside) {
            if (from - reached > 0.15 * size) apart = true
            open += Math.max(0, Math.min(to, wide) - Math.max(from, reached, 0))
            reached = Math.max(reached, to)
        }
        const off = (list: [number, number][]) => {
            const [from, to] = [Math.min(...list.map((row) => row[0])), Math.max(...list.map((row) => row[1]))]
            return Math.max(Math.abs(from), Math.abs(to - wide), Math.abs(to - from - wide)) > 0.4 * size
        }
        // Uma fresta fora do vão não completa a largura dele, mas longe demais também é divergência.
        if (split || apart || wide - open > 0.4 * size + 1e-6 || off(inside) || off(spans)) push({ ...s, key: `gap:${fingerprint(s)}`, message: "Confira posição e largura dos vãos" })
    }
    // Uma porta secreta não aparece na arte de propósito, e a beirada de um abismo não é parede.
    const hidden = new Set([...g.doors.filter((o) => o.secret).map((o) => o.wall), ...g.walls.filter((w) => w.void).map((w) => w.id)])
    const state = new Map<string, { kind: "missing" | "shift" | "unsure"; far: number }>()
    for (const [id, s] of lines) {
        if (hidden.has(id)) continue
        const far = mean(s, seen)
        if (far > 1) state.set(id, { kind: "missing", far })
        else if (far > 0.5) state.set(id, { kind: "shift", far })
        else if (length(diff(s.a, s.b)) >= size && (!contrast(s) || seen.some((t) => t.uncertain && away(at(s, 0.5), [t]) < 0.5))) state.set(id, { kind: "unsure", far })
    }
    const touching = new Map<string, string[]>()
    for (const w of g.walls) for (const v of [w.a, w.b]) touching.set(v, [...(touching.get(v) ?? []), w.id])
    const ends = new Map(g.walls.map((w) => [w.id, [w.a, w.b]])),
        done = new Set<string>()
    for (const [id, { kind }] of state) {
        if (done.has(id)) continue
        const run = [id]
        done.add(id)
        for (const here of run)
            for (const next of ends.get(here)!.flatMap((v) => touching.get(v)!))
                if (!done.has(next) && state.get(next)?.kind === kind) {
                    done.add(next)
                    run.push(next)
                }
        const longest = run.reduce((best, one) => (length(diff(lines.get(one)!.a, lines.get(one)!.b)) > length(diff(lines.get(best)!.a, lines.get(best)!.b)) ? one : best)),
            s = lines.get(longest)!,
            many = run.length > 1 ? ` · ${run.length} trechos` : ""
        const text = { missing: "Contorno sem correspondência visual.", shift: `Contorno com desvio de até ${Math.max(...run.map((one) => state.get(one)!.far)).toFixed(2)} célula(s)`, unsure: "Trecho incerto ou de baixo contraste" }[kind]
        push({ ...s, key: `${kind}:${fingerprint(s)}`, message: text + many })
    }
    return issues
}
export function compare(d: Draft, detected: z.infer<typeof analysis>, contrast: (s: Segment) => boolean) {
    if (isFree(d.current.plan)) return compareContour(d, detected, contrast)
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

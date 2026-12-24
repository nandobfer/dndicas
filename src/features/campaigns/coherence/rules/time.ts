import { storyDate, durationText } from "../../arcs/calendar"
import { elapsed } from "../../arcs/clocks"
import { propose } from "../../arcs/propose"
import type { StoryDate } from "../../arcs/types"
import { hasHappened } from "../../plan/view"
import { areExclusive, type Context } from "../context"
import { quote } from "../text"
import type { Draft, Evidence } from "../types"

type Dated = StoryDate & { start: number; nodeId: string }
const endOf = (date: Dated) => date.end ?? date.start

/** Prazos, ordem das datas e tempo de viagem. Só compara o que o mestre registrou: o mapa não tem escala. */
export function time(context: Context): Draft[] {
    const { story, calendar, graph, closed, board, entries, journeys, regions } = context
    const { tree } = graph
    const now = elapsed(story.spans)
    const loose = story.spans.some((span) => span.hours === null)
    const say = (hours: number) => storyDate(calendar, hours)
    const drafts: Draft[] = []
    const base = { kind: "time" as const, entryIds: [] as string[], targets: [] as string[] }
    const shown = (date: StoryDate & { start: number }): Evidence => ({ kind: "date", id: date.id, label: `Data de ${quote(date.title)}`, text: `${date.certainty === "approximate" ? "Por volta de " : ""}${say(date.start)}${date.end !== null && date.end !== date.start ? ` até ${say(date.end)}` : ""}.` })
    const clock: Evidence = { kind: "span", id: "now", label: "Tempo da história", text: `Passaram ${durationText(now)}: agora é ${say(now)}.` }

    const dated = story.dates.filter((date): date is Dated => date.start !== null && date.certainty !== "unknown" && !!date.nodeId && tree.byId.has(date.nodeId) && !closed.has(date.nodeId))
    const past = (id: string) => board.table.done.has(id) || hasHappened(tree.byId.get(id), board.lived)
    const byNode = new Map(dated.map((date) => [date.nodeId, date]))

    for (const date of dated) {
        const node = tree.byId.get(date.nodeId)!
        // O que já devia ter acontecido.
        if (!past(node.id) && endOf(date) < now)
            drafts.push({ ...base, key: `time:past:${date.id}`, nature: date.certainty === "approximate" || loose ? "doubtful" : "contradiction", severity: "attention", root: `date:${date.id}`, rootTitle: `Data de ${quote(node.title)}`, title: `A data de ${quote(node.title)} já passou`, text: `Está marcada para antes de agora, e isto ainda não aconteceu.${loose ? " Há tempo sem duração registrada, então a conta pode estar incompleta." : ""}`, evidence: [shown(date), clock], suggestion: "Marque outra data, ou corrija quanto tempo passou.", adjust: "Marque outra data." })
        // O que vem antes no plano, mas depois no calendário.
        for (const id of new Set([...node.requires.flatMap((group) => (group.mode === "all" ? group.nodeIds : [])), ...(graph.sources.get(node.id) ?? [])])) {
            const before = byNode.get(id)
            if (!before || before.start <= endOf(date) || (past(id) && past(node.id))) continue
            const first = tree.byId.get(id)!
            const unsure = [date, before].some((row) => row.certainty === "approximate")
            drafts.push({ ...base, key: `time:order:${before.id}:${date.id}`, nature: unsure ? "doubtful" : "contradiction", severity: unsure ? "detail" : "attention", root: `date:${date.id}`, rootTitle: `Data de ${quote(node.title)}`, title: `${quote(node.title)} está marcada para antes de ${quote(first.title)}`, text: `No plano, ${quote(first.title)} vem primeiro. As datas dizem o contrário.`, evidence: [shown(before), shown(date)], suggestion: "Troque uma das datas, ou a ordem no plano." })
        }
        // O relógio do mesmo arco vence antes.
        for (const row of story.clocks) {
            if (row.deadline === null || !row.arcId || !node.arcIds.includes(row.arcId) || past(node.id) || date.start <= row.deadline || row.deadline < now) continue
            drafts.push({ ...base, key: `time:deadline:${row.id}:${date.id}`, nature: date.certainty === "approximate" ? "doubtful" : "contradiction", severity: "attention", root: `clock:${row.id}`, rootTitle: `Prazo de ${quote(row.title)}`, title: `${quote(node.title)} acontece depois do prazo de ${quote(row.title)}`, text: "Os dois são do mesmo arco, e o prazo vence antes.", evidence: [{ kind: "clock", id: row.id, label: `Relógio ${quote(row.title)}`, text: `Vence em ${say(row.deadline)}.${row.effect ? ` ${row.effect}` : ""}` }, shown(date)], suggestion: "Adiante a cena, marque outro prazo, ou aceite que o grupo chega tarde e ignore com o motivo.", adjust: "Adiante a cena ou marque outro prazo." })
        }
    }

    for (const row of propose(story)) {
        const own = row.kind === "deadline" ? story.clocks.find((item) => item.id === row.clockId) : undefined
        if (!own) continue
        drafts.push({ ...base, key: `time:due:${own.id}`, nature: loose ? "doubtful" : "contradiction", severity: "attention", root: `clock:${own.id}`, rootTitle: `Prazo de ${quote(own.title)}`, title: `O prazo de ${quote(own.title)} venceu`, text: `O relógio não completou e ninguém decidiu o que aconteceu.${own.effect ? ` Quando completa: ${own.effect}` : ""}`, evidence: [{ kind: "clock", id: own.id, label: `Relógio ${quote(own.title)}`, text: `Venceu em ${say(own.deadline!)}.` }, clock], suggestion: "Decida o prazo em Arcos e tempo." })
    }

    // De um lugar ao próximo, entre itens com data.
    const placeOf = (id: string) => {
        const places = tree.byId.get(id)!.involved.filter((entry) => entries.get(entry)?.kind === "location")
        return places.length === 1 ? places[0]! : null
    }
    const holds = (outer: string, inner: string) => {
        const seen = new Set<string>()
        for (let id = regions.get(inner) ?? entries.get(inner)?.location ?? null; id && !seen.has(id); id = regions.get(id) ?? entries.get(id)?.location ?? null) {
            if (id === outer) return true
            seen.add(id)
        }
        return false
    }
    const stays = dated.flatMap((date) => (tree.byId.get(date.nodeId)!.kind === "scene" && placeOf(date.nodeId) ? [{ date, place: placeOf(date.nodeId)! }] : [])).sort((a, b) => a.date.start - b.date.start)
    const together = (a: Dated, b: Dated) => !areExclusive(context, a.nodeId, b.nodeId)
    // Só trechos do mesmo itinerário: cenas de caminhos alternativos nunca acontecem as duas, e entre elas ninguém viaja.
    const legs = stays.flatMap((to, i) => {
        const earlier = stays.slice(0, i).filter((from) => together(from.date, to.date))
        return earlier.flatMap((from, at) => (earlier.slice(at + 1).some((mid) => together(from.date, mid.date)) ? [] : [{ from, to }]))
    })
    for (const { from, to } of legs) {
        if (from.place === to.place || past(to.date.nodeId) || holds(from.place, to.place) || holds(to.place, from.place)) continue
        const [a, b] = [entries.get(from.place)!, entries.get(to.place)!]
        const gap = to.date.start - endOf(from.date)
        if (gap < 0) continue
        const at = (stops: readonly { entryId: string }[], id: string) => stops.findIndex((stop) => stop.entryId === id)
        const routes = journeys.filter(({ stops }) => at(stops, a.id) >= 0 && at(stops, b.id) >= 0)
        const known = routes.flatMap((route) => {
            const [x, y] = [at(route.stops, a.id), at(route.stops, b.id)]
            // Só a viagem inteira tem duração: um trecho dela não diz quanto dura cada parte.
            const whole = Math.abs(x - y) === route.stops.length - 1
            return whole ? story.spans.flatMap((span) => (span.kind === "travel" && span.routeId === route.id && span.hours !== null && span.hours > 0 ? [{ route, span, hours: span.hours }] : [])) : []
        })
        const ids = { entryIds: [a.id, b.id], root: `travel:${[a.id, b.id].sort().join(":")}`, rootTitle: `Viagem entre ${a.title} e ${b.title}` }
        const between = `${quote(tree.byId.get(from.date.nodeId)!.title)} e ${quote(tree.byId.get(to.date.nodeId)!.title)}`
        const own = { ...base, ...ids, key: `time:travel:${from.date.id}:${to.date.id}` }
        if (!known.length) {
            const route = routes[0]
            drafts.push({ ...own, nature: "missing", severity: "detail", title: `Não se sabe quanto dura a viagem de ${a.title} a ${b.title}`, text: `Há ${durationText(gap)} entre ${between}, e ${route ? `o trajeto ${quote(route.name)} não tem duração registrada` : "nenhum trajeto do atlas liga os dois lugares"}.`, evidence: [shown(from.date), shown(to.date), ...(route ? [{ kind: "journey" as const, id: route.id, label: `Trajeto ${quote(route.name)}`, text: "Sem duração registrada." }] : [])], suggestion: "Registre quanto tempo o trajeto leva, em Arcos e tempo." })
            continue
        }
        // Vale a viagem mais rápida que já se registrou.
        const best = known.reduce((min, row) => (row.hours < min.hours ? row : min))
        if (gap >= best.hours) continue
        const unsure = [from.date, to.date, best.span].some((row) => row.certainty !== "exact")
        drafts.push({ ...own, nature: unsure ? "doubtful" : "contradiction", severity: unsure ? "detail" : "attention", title: `Não dá tempo de ir de ${a.title} a ${b.title}`, text: `Há ${durationText(gap)} entre ${between}, e o trajeto leva ${durationText(best.hours)}.`, evidence: [{ kind: "span", id: best.span.id, label: `Trajeto ${quote(best.route.name)}`, text: `Leva ${durationText(best.hours)}.` }, shown(from.date), shown(to.date)], suggestion: "Mude uma das datas, ou conte como o grupo chega mais rápido." })
    }
    return drafts
}

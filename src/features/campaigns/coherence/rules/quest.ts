import type { PlanNode } from "../../plan/types"
import { hasHappened } from "../../plan/view"
import { fateOf, isGone, statusEvidence, statusRoot, statusTitle, type Closing, type Context } from "../context"
import { cites, excuseIn, list, quote } from "../text"
import type { Draft, Entry, Evidence } from "../types"

/** Quem está ligado à missão no diário, em qualquer dos dois sentidos. Um vínculo encerrado não conta. */
export const linkedTo = ({ entries }: Pick<Context, "entries">, entry: Entry) =>
    [...entries.values()].filter((other) => other.id !== entry.id && (other.relations.some((row) => row.entryId === entry.id && !row.until) || entry.relations.some((row) => row.entryId === other.id && !row.until)))

/** Itens do plano que falam da missão, neles ou no que está escrito neles. */
export const nodesOf = ({ graph }: Pick<Context, "graph">, entryId: string): PlanNode[] => [...new Set((graph.citing.get(entryId) ?? []).flatMap((id) => graph.units.get(id)?.nodeId ?? []))].flatMap((id) => graph.tree.byId.get(id) ?? [])

export function closingText({ graph }: Pick<Context, "graph">, { why, by }: Closing): string {
    const other = by ? quote(graph.tree.byId.get(by)?.title ?? "") : null
    if (why === "skipped") return "O mestre pulou esta cena."
    if (why === "loop") return "As dependências formam um círculo: nenhuma delas pode acontecer primeiro."
    if (why === "path") return other ? `A história seguiu por ${other}.` : "Só se chegava aqui pelo caminho que ficou para trás."
    if (why === "requires") return other ? `Exige ${other}, que não vai mais acontecer.` : "Exige algo que não vai mais acontecer."
    return other ? `Fica em ${other}, que não vai mais acontecer.` : "Fica num lugar que não vai mais acontecer."
}

export function quest(context: Context): Draft[] {
    const { entries, closed, graph, board, targets, readings } = context
    const drafts: Draft[] = []
    const nodeEvidence = (node: PlanNode, closing: Closing): Evidence => ({ kind: targets.has(node.id) ? "target" : "node", id: node.id, label: quote(node.title), text: closingText(context, closing) })

    // Marcos e cenas preparadas que perderam o que exigiam. O que o próprio mestre pulou, ou o caminho que ficou para trás, já se sabe.
    for (const [id, closing] of closed) {
        const node = graph.tree.byId.get(id)!
        if (!["requires", "loop"].includes(closing.why) || !["milestone", "scene", "session"].includes(node.kind) || !(targets.has(id) || node.kind === "milestone")) continue
        const cause = closing.by ? graph.tree.byId.get(closing.by) : undefined
        const own = closing.by ? closed.get(closing.by) : undefined
        drafts.push({
            key: `quest:node:${id}`,
            kind: "quest",
            nature: "contradiction",
            severity: node.kind === "scene" ? "attention" : "blocks",
            root: cause ? `node:${cause.id}` : "loop",
            rootTitle: cause ? `${quote(cause.title)} não vai mais acontecer` : "Dependências em círculo",
            title: `${quote(node.title)} não tem mais como acontecer`,
            text: closingText(context, closing),
            evidence: [...(cause && own ? [nodeEvidence(cause, own)] : []), nodeEvidence(node, closing)],
            entryIds: [],
            suggestion: closing.why === "loop" ? "Tire uma das exigências no plano." : "Dê outro caminho até aqui, ou tire a exigência no plano.",
            targets: targets.has(id) ? [id] : [],
            byHand: true,
        })
    }

    for (const entry of entries.values()) {
        if (entry.kind !== "quest" || (entry.status && entry.status !== "active")) continue
        const nodes = nodesOf(context, entry.id).filter((node) => node.kind !== "chapter")
        const past = (node: PlanNode) => board.table.done.has(node.id) || hasHappened(node, board.lived)
        const future = nodes.filter((node) => !past(node))
        const main = entry.scope === "main"
        const own = { kind: "quest" as const, byHand: true as const, title: `A missão ${quote(entry.title)} ficou sem saída`, suggestion: "Dê outro caminho para a missão, ou marque no diário que ela falhou.", adjust: "Dê outro caminho para a missão." }
        const about: Evidence = { kind: "entry", id: entry.id, label: `Missão ${quote(entry.title)}`, text: entry.steps.length ? entry.steps.map((step) => `${step.done ? "Feita" : "Falta"}: ${step.text}`).join(" · ") : "Ativa no diário." }
        if (future.length && future.every((node) => closed.has(node.id)))
            drafts.push({ ...own, key: `quest:scenes:${entry.id}`, nature: "contradiction", severity: main ? "blocks" : "attention", root: `quest:${entry.id}`, rootTitle: `Missão ${quote(entry.title)}`, text: `Tudo o que faltava dela no plano não vai mais acontecer: ${list(future.map((node) => quote(node.title)))}.`, evidence: [about, ...future.map((node) => nodeEvidence(node, closed.get(node.id)!))], entryIds: [entry.id], targets: future.flatMap((node) => (targets.has(node.id) ? [node.id] : [])) })

        const told = new Set<string>()
        const near = future.flatMap((node) => (targets.has(node.id) && !closed.has(node.id) ? [node.id] : []))
        for (const step of entry.steps) {
            if (step.done) continue
            for (const person of entries.values()) {
                if (!isGone(person) || told.has(person.id)) continue
                const read = readings.find((row) => row.type === "quest" && row.entryId === entry.id && row.needs === person.id && row.quote === step.text)
                if (!read && !cites(step.text, person)) continue
                told.add(person.id)
                const excuse = read ? null : excuseIn(step.text, person)
                drafts.push({
                    ...own,
                    key: `quest:person:${entry.id}:${person.id}`,
                    nature: excuse ? "intentional" : "contradiction",
                    severity: excuse ? "detail" : read && main ? "blocks" : "attention",
                    ...(read ? { by: "ai" as const, certainty: read.certainty } : {}),
                    root: statusRoot(person),
                    rootTitle: statusTitle(person),
                    title: `A missão ${quote(entry.title)} conta com ${person.title}`,
                    text: excuse ? "A etapa parece já contar com isso." : read ? read.why : `Uma etapa que falta fala de ${person.title}, que ${fateOf(person)}.`,
                    evidence: [statusEvidence(person), { kind: "entry", id: entry.id, label: `Missão ${quote(entry.title)}`, text: step.text }],
                    entryIds: [entry.id, person.id],
                    suggestion: excuse ? "Se for essa a intenção, ignore com o motivo." : `Conte como a missão segue sem ${person.title}, ou mude a etapa no diário.`,
                    adjust: `Dê ao grupo um jeito de seguir a missão que não dependa de ${person.title}.`,
                    targets: excuse ? [] : near,
                })
            }
        }
        for (const person of linkedTo(context, entry)) {
            if (!isGone(person) || told.has(person.id)) continue
            drafts.push({ ...own, key: `quest:person:${entry.id}:${person.id}`, nature: "missing", severity: "detail", root: statusRoot(person), rootTitle: statusTitle(person), title: `Não se sabe se a missão ${quote(entry.title)} depende de ${person.title}`, text: "Há um vínculo entre os dois no diário, e nenhuma etapa diz se a missão segue sem essa pessoa.", evidence: [statusEvidence(person), about], entryIds: [entry.id, person.id], suggestion: "Escreva nas etapas o que ainda falta, ou encerre o vínculo.", adjust: "Escreva nas etapas o que a missão ainda exige.", targets: [] })
        }
    }
    return drafts
}

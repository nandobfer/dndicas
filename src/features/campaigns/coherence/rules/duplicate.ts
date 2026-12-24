import { listNames } from "../../rewards/rules"
import { areExclusive, rolesOf, targetEvidence, whereOf, type Context } from "../context"
import { cites, quote, wholeText } from "../text"
import type { Draft, Entry, Evidence } from "../types"
import type { Target } from "../../reconcile/types"

interface Promise {
    target: Target
    entry: Entry
    count: number
}
/** Só um registro do diário é único: um item do catálogo pode se repetir quantas vezes o mestre quiser. */
const promisesOf = ({ ahead, entries }: Context): Promise[] =>
    ahead.flatMap((target) => {
        if (target.subject.kind !== "script" || target.subject.content.kind !== "reward") return []
        const rows = target.subject.content.items.flatMap((row) => (row.ref?.type === "entry" && row.type !== "document" ? [{ id: row.ref.id, count: row.count }] : []))
        return [...Map.groupBy(rows, (row) => row.id)].flatMap(([id, own]) => {
            const entry = entries.get(id)
            return entry?.kind === "item" ? [{ target, entry, count: own.reduce((sum, row) => sum + row.count, 0) }] : []
        })
    })

export function duplicate(context: Context): Draft[] {
    const { entries, deliveries } = context
    const drafts: Draft[] = []
    const base = (entry: Entry) => ({ kind: "duplicate" as const, root: `item:${entry.id}`, rootTitle: `Item ${quote(entry.title)}`, entryIds: [entry.id] })
    const promise = ({ target, entry, count }: Promise): Evidence => targetEvidence(context, target, `Promete ${count > 1 ? `${count}× ` : ""}${entry.title}.`)

    for (const [entryId, rows] of Map.groupBy(promisesOf(context), (row) => row.entry.id)) {
        const entry = entries.get(entryId)!
        const ids = rows.map((row) => row.target.id)
        if (rows.length > 1 || rows[0]!.count > 1) {
            // Prêmios de caminhos alternativos: só um deles acontece.
            const apart = rows.length > 1 && rows.every((a, i) => a.count === 1 && rows.slice(i + 1).every((b) => areExclusive(context, a.target.nodeId, b.target.nodeId)))
            drafts.push({
                ...base(entry),
                key: `duplicate:${entryId}`,
                nature: apart ? "intentional" : "contradiction",
                severity: apart ? "detail" : "attention",
                title: `${quote(entry.title)} é prometido mais de uma vez`,
                text: apart ? "As promessas ficam em caminhos alternativos: só uma delas deve acontecer." : `O mesmo registro do diário aparece ${rows.length > 1 ? `em ${rows.length} recompensas` : `${rows[0]!.count} vezes na mesma recompensa`}. Ele existe uma vez só.`,
                evidence: rows.map(promise),
                suggestion: apart ? "Confira se os caminhos continuam separados. Se for essa a intenção, ignore com o motivo." : "Deixe o item num lugar só, ou troque um deles por outro item ou por um do catálogo.",
                adjust: "Deixe o item num lugar só, ou troque um deles por outro item.",
                targets: ids,
            })
        }
        const given = deliveries.filter((row) => row.entryId === entryId && row.holders.length && !ids.includes(row.blockId))
        if (given.length) {
            const names = listNames(given.flatMap((row) => row.holders.map((holder) => holder.name)))
            drafts.push({
                ...base(entry),
                key: `delivered:${entryId}`,
                nature: "contradiction",
                severity: "attention",
                title: `${quote(entry.title)} já foi entregue e ainda é prometido`,
                text: `Está com ${names} e continua como recompensa em ${listNames(rows.map((row) => whereOf(context, row.target)))}.`,
                evidence: [...given.map((row): Evidence => ({ kind: "entry", id: entryId, label: `Entrega em ${quote(row.title)}`, text: `Entregue a ${listNames(row.holders.map((holder) => holder.name))}.` })), ...rows.map(promise)],
                suggestion: "Troque a recompensa que ainda não foi jogada, ou desfaça a entrega se ela não valeu.",
                adjust: "Troque esta recompensa por outra.",
                targets: ids,
            })
            continue
        }
        const holder = entry.holder ? entries.get(entry.holder) : undefined
        if (!holder) continue
        for (const row of rows) {
            const node = context.graph.tree.byId.get(row.target.nodeId)
            const near = context.ahead.filter((target) => target.nodeId === row.target.nodeId)
            // Quem está com o item faz parte da cena: é dali que ele sai.
            const there = node?.involved.includes(holder.id) || near.some((target) => rolesOf(target).some((role) => role.entryId === holder.id) || cites(wholeText(target), holder)) || (node && cites(node.summary, holder))
            const party = Boolean(holder.characterId)
            if (there && !party) continue
            drafts.push({
                ...base(entry),
                key: `holder:${entryId}:${row.target.id}`,
                nature: party ? "contradiction" : "missing",
                severity: party ? "attention" : "detail",
                title: party ? `${quote(entry.title)} já está com ${holder.title}` : `Falta dizer como ${quote(entry.title)} sai de ${holder.title}`,
                text: party ? `O diário diz que o item já é de ${holder.title}, e ${whereOf(context, row.target)} o promete de novo.` : `O diário diz que o item está com ${holder.title}, que não aparece em ${quote(node?.title ?? "")}.`,
                evidence: [{ kind: "entry", id: entryId, label: `Diário: ${entry.title}`, text: `Com quem está: ${holder.title}.` }, promise(row)],
                entryIds: [entryId, holder.id],
                suggestion: party ? "Troque a recompensa, ou corrija no diário com quem o item está." : "Conte na cena como o item chega ao grupo, ou corrija no diário com quem ele está.",
                adjust: party ? "Troque esta recompensa por outra." : "Conte na cena como o item chega ao grupo.",
                targets: [row.target.id],
            })
        }
    }

    // Entregue a um personagem, e o diário diz que está com outra pessoa.
    for (const [entryId, rows] of Map.groupBy(deliveries, (row) => row.entryId)) {
        const entry = entries.get(entryId)
        const holder = entry?.holder ? entries.get(entry.holder) : undefined
        const holders = rows.flatMap((row) => row.holders)
        if (!entry || !holder || !holders.length || (holder.characterId && holders.some((row) => row.characterId === holder.characterId))) continue
        const names = listNames([...new Set(holders.map((row) => row.name))])
        drafts.push({
            ...base(entry),
            key: `owner:${entryId}`,
            nature: "doubtful",
            severity: "detail",
            title: `Não está claro com quem está ${quote(entry.title)}`,
            text: `As entregas dizem que está com ${names}; o diário, com ${holder.title}. O item pode ter mudado de mãos depois.`,
            evidence: [{ kind: "entry", id: entryId, label: "Entregas", text: `Entregue a ${names}.` }, { kind: "entry", id: entryId, label: `Diário: ${entry.title}`, text: `Com quem está: ${holder.title}.` }],
            entryIds: [entryId, holder.id],
            suggestion: "Corrija no diário com quem o item está, ou transfira a entrega.",
            adjust: "Transfira a entrega.",
            targets: [],
        })
    }
    return drafts
}

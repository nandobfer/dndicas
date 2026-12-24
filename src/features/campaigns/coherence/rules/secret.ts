import { mentions } from "../../journal/aliases"
import { journalRefs } from "../../reconcile/links"
import { ALOUD_BLOCKS } from "../../session-prep/constants"
import { targetEvidence, whereOf, type Context } from "../context"
import { passagesOf, plainText, quote, sentenceWith } from "../text"
import type { Draft, Evidence } from "../types"

export interface Shared {
    /** Item da preparação que o entrega; nulo, algo já liberado. */
    targetId: string | null
    id: string
    where: string
    text: string
    evidence: (text: string) => Evidence
}
/** O que os jogadores ouvem ou recebem: leitura em voz alta, o que uma pista revela, documentos de entrega e informações liberadas. */
export function sharedTexts(context: Context): Shared[] {
    const { ahead, entries, knowledge } = context
    return [
        ...ahead.flatMap((target): Shared[] => {
            if (target.subject.kind !== "script") return []
            const { content } = target.subject
            const own = passagesOf(target).filter((row) => ALOUD_BLOCKS.has(content.kind) || (content.kind === "clue" && row.key === "reveals"))
            const papers = content.kind === "reward" ? content.items.flatMap((row) => (row.type === "document" && row.ref?.type === "entry" ? (entries.get(row.ref.id) ?? []) : [])) : []
            return [
                ...own.map((row): Shared => ({ targetId: target.id, id: target.id, where: whereOf(context, target), text: row.text, evidence: (text) => targetEvidence(context, target, text) })),
                ...papers.map((entry): Shared => ({ targetId: null, id: entry.id, where: `o documento ${quote(entry.title)}`, text: `${entry.title}\n${entry.body}`, evidence: (text) => ({ kind: "entry", id: entry.id, label: `Documento ${quote(entry.title)}`, text }) })),
            ]
        }),
        ...knowledge.flatMap((row): Shared[] => (row.released && row.text ? [{ targetId: null, id: row.id, where: `uma informação liberada sobre ${quote(entries.get(row.entryId)?.title ?? "")}`, text: row.text, evidence: (text) => ({ kind: "knowledge", id: row.id, label: "Informação liberada", text }) }] : [])),
    ]
}

export function secret(context: Context): Draft[] {
    const { entries, knowledge } = context
    const known = new Set(knowledge.flatMap((row) => (row.party && row.reveals ? [row.reveals.alias ? `${row.entryId}:${row.reveals.alias}` : row.reveals.entryId!] : [])))
    const drafts = new Map<string, Draft>()
    for (const shared of sharedTexts(context)) {
        for (const entry of entries.values()) {
            const own = { kind: "secret" as const, root: `secret:${entry.id}`, rootTitle: `O que se esconde sobre ${quote(entry.title)}`, entryIds: [entry.id], targets: shared.targetId ? [shared.targetId] : [] }
            for (const { name, secret } of entry.aliases) {
                if (!secret || known.has(`${entry.id}:${name}`) || !mentions(plainText(shared.text), name)) continue
                const key = `secret:alias:${entry.id}:${shared.id}`
                drafts.set(key, { ...own, key, nature: "contradiction", severity: "attention", title: `${quote(name)} é um apelido secreto e aparece no que os jogadores recebem`, text: `Está em ${shared.where}.`, evidence: [{ kind: "entry", id: entry.id, label: `Diário: ${entry.title}`, text: `${quote(name)} é um apelido secreto.` }, shared.evidence(sentenceWith(shared.text, (row) => mentions(plainText(row), name)))], suggestion: "Troque o nome por um que o grupo já conheça. Se é aqui que ele é revelado, ignore com o motivo.", adjust: "Troque o apelido por um nome que o grupo já conheça." })
            }
            if (!entry.masterOnly || known.has(entry.id) || entry.id === shared.id || !journalRefs(shared.text).includes(entry.id)) continue
            const key = `secret:link:${entry.id}:${shared.id}`
            const real = entry.kind === "secret"
            drafts.set(key, {
                ...own,
                key,
                // Quem ainda vai aparecer pela primeira vez também está "Só mestre".
                nature: real ? "contradiction" : "intentional",
                severity: real ? "attention" : "detail",
                title: real ? `O segredo ${quote(entry.title)} é citado no que os jogadores recebem` : `${quote(entry.title)} ainda é só do mestre e aparece no que os jogadores recebem`,
                text: real ? `Está em ${shared.where}.` : `Está em ${shared.where}. Pode ser a primeira vez que o grupo ouve falar disto.`,
                evidence: [{ kind: "entry", id: entry.id, label: `Diário: ${entry.title}`, text: "Só mestre." }, shared.evidence(sentenceWith(shared.text, (row) => journalRefs(row).includes(entry.id)))],
                suggestion: real ? "Tire a citação deste texto, ou libere o segredo quando for a hora." : "Se for a apresentação, ignore com o motivo. Senão, tire a citação.",
                adjust: "Tire a citação deste texto.",
            })
        }
    }
    for (const row of context.readings) {
        if (row.type !== "secret") continue
        const [entry, target] = [entries.get(row.entryId), context.ahead.find((item) => item.id === row.targetId)]
        const key = `secret:told:${row.entryId}:${row.targetId}`
        if (!entry || !target || known.has(entry.id) || (entry.kind === "secret" && !entry.masterOnly) || [...drafts.values()].some((draft) => draft.entryIds.includes(entry.id) && draft.targets.includes(target.id))) continue
        drafts.set(key, { key, kind: "secret", nature: "contradiction", severity: "attention", certainty: row.certainty, by: "ai", root: `secret:${entry.id}`, rootTitle: `O que se esconde sobre ${quote(entry.title)}`, title: `O texto parece contar o que se esconde sobre ${quote(entry.title)}`, text: row.why, evidence: [{ kind: "entry", id: entry.id, label: `Diário: ${entry.title}`, text: entry.masterOnly ? "Só mestre." : "Tem informação que o grupo ainda não recebeu." }, targetEvidence(context, target, row.quote)], entryIds: [entry.id], suggestion: "Reescreva o trecho sem entregar o segredo. Se é aqui que ele é revelado, ignore com o motivo.", adjust: "Reescreva o trecho sem entregar o segredo.", targets: [target.id] })
    }
    return [...drafts.values()]
}

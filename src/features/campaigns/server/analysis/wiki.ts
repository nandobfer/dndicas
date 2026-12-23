import { relevantRecords, resolveTarget, type WikiRecord } from "../../analysis/matching"
import { parseWiki } from "../../analysis/schema"
import { contradicts, mergeProposals, wikiDetailsOf, wikiGroups, type WikiContent, type WikiGroup } from "../../analysis/wiki"
import { nameKey } from "../../journal/aliases"
import { statusesOf, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import { items, type Evidence } from "../../models/session-analysis"
import type { Draft } from "./items"
import { wikiPrompt } from "./prompts"
import { loadRecords, recordOf } from "./records"
import { coded, isPrivateEvidence, resolve, unique, type AiStage, type StageInput } from "./stages"

/**
 * Propostas para o diário (DND-103), uma etapa por grupo de entidades. Só entra o que ocorreu. O modelo escolhe entre os
 * registros que o servidor ofereceu; o servidor confere o nome, marca ambiguidade e divergência e junta repetidas.
 */
type Proposal = { identity: string; content: WikiContent; evidence: Evidence[] }

export async function wikiStage(input: StageInput, group: WikiGroup): Promise<AiStage | null> {
    const { source, facts, recap } = input
    // O que veio de anotação só entra aqui, e a proposta que o cita leva o alerta (DND-132).
    const events = [...input.events, ...input.notes]
    const { list, known } = coded(events.filter((event) => event.nature === "ocorreu"))
    if (!list.length) return null
    const kinds: readonly JournalEntryKind[] = wikiGroups[group].kinds
    // Relações e mudanças que a etapa de análise já confirmou ajudam a descrever quem participou.
    const insights = group === "people" ? input.insights.filter((row) => row.nature === "ocorreu" && row.evidence.length && ["character", "relationship"].includes(row.section)) : []
    insights.forEach((row, i) => {
        known.set(`A${i + 1}`, { nature: "ocorreu", evidence: row.evidence })
        list.push({ code: `A${i + 1}`, text: `[análise] ${row.about}: ${row.text}` })
    })
    const records = (await loadRecords(source.campaignId, source.id)).filter((record) => kinds.includes(record.kind))
    const cited = events.flatMap((event) => event.about)
    const offered = relevantRecords(records, cited, list.map((row) => row.text).join("\n"))
    const applied = await items().find({ session: source.id, group: "wiki", stage: `wiki:${group}`, applied: { $exists: true } }).toArray()
    const chapter = group === "story" && recap ? { title: recap.title, text: recap.summary.text, evidence: recap.summary.evidence } : null

    const propose = (row: NonNullable<ReturnType<typeof parseWiki>>[number]): Proposal[] => {
        const { evidence } = resolve(row.refs, known)
        const kind = kinds.includes(row.kind) ? row.kind : kinds[0]!
        if (!evidence.length) return []
        const claimed = offered[Number(/^C(\d+)$/.exec(row.target)?.[1]) - 1]?.id ?? null
        const { target, options } = resolveTarget({ name: row.name, aliases: row.aliases, claimed }, records)
        const record = recordOf(records, target)
        const details = wikiDetailsOf(record?.kind ?? kind, row)
        const status = (statusesOf(record?.kind ?? kind) as readonly string[]).includes(row.status ?? "") ? (row.status as JournalEntryStatus) : null
        const title = record?.title ?? row.name
        const names = new Set([title, ...(record?.names ?? [])].map(nameKey))
        return [
            {
                identity: `${group}:${record?.id ?? `new:${nameKey(row.name)}`}`,
                content: {
                    title,
                    kind: record?.kind ?? kind,
                    text: row.text,
                    status: status === record?.entry?.status ? null : status,
                    // Apelido novo nasce só do mestre: pode ser justamente o segredo.
                    aliases: [row.name, ...row.aliases].filter((name, i, all) => !names.has(nameKey(name)) && all.findIndex((other) => nameKey(other) === nameKey(name)) === i).map((name) => ({ name, secret: true })),
                    relations: row.relations.filter((relation) => !names.has(nameKey(relation.name))),
                    timeline: group === "story" && !record?.entry?.timeline ? { order: null, label: row.timeline ?? "" } : null,
                    ...(details ? { details } : {}),
                    attachments: [],
                    mode: "append",
                    target,
                    options,
                    conflict: record?.entry ? (row.conflict ?? "") : "",
                    base: record?.entry?.revision ?? null,
                },
                evidence,
            },
        ]
    }

    return {
        prompt: wikiPrompt(facts, group, offered, list),
        // O capítulo não passa pela IA: refazer só o resumo não repete esta chamada.
        ids: [offered.map((record) => record.id), [...known.values()].map((source) => source.evidence)],
        parse: (answer): Proposal[] | null => {
            const rows = parseWiki(answer)
            if (!rows) return null
            const merged = new Map<string, Proposal>()
            for (const proposal of rows.flatMap(propose)) {
                const before = merged.get(proposal.identity)
                merged.set(proposal.identity, before ? { ...before, content: mergeProposals(before.content, proposal.content), evidence: unique([...before.evidence, ...proposal.evidence]) } : proposal)
            }
            return [...merged.values()]
        },
        drafts: (output) => ({ group: "wiki", list: [...(chapter ? [chapterOf(chapter)] : []), ...(output as Proposal[])].map((proposal) => draftOf(proposal, records, applied)) }),
    }
}

const chapterOf = ({ title, text, evidence }: { title: string; text: string; evidence: Evidence[] }): Proposal => ({
    identity: "story:chapter",
    content: { title, kind: "chapter", text, status: null, aliases: [], relations: [], timeline: { order: null, label: "" }, attachments: [], mode: "append", target: "new", options: [], conflict: "", base: null },
    evidence,
})

function draftOf({ identity, content, evidence }: Proposal, records: WikiRecord[], applied: { fingerprint: string; applied?: { entryId: string } }[]): Draft {
    const record = recordOf(records, content.target)
    // A entrada que nasceu de um item já aprovado é esse mesmo item, não uma proposta nova.
    const same = record?.entry && applied.find((item) => item.applied?.entryId === record.entry!.id)
    return {
        section: "entry",
        identity,
        ...(same ? { fingerprint: same.fingerprint } : {}),
        nature: "ocorreu",
        machine: content,
        evidence,
        alerts: [
            ...(evidence.length ? [] : (["evidence"] as const)),
            ...(isPrivateEvidence(evidence) ? (["private"] as const) : []),
            ...(content.target ? [] : (["ambiguous"] as const)),
            ...(content.conflict || contradicts(record?.entry?.status ?? null, content.status) ? (["divergent"] as const) : []),
        ],
    }
}

export const wikiGroupOfKey = (key: string) => key.split(":")[1] as WikiGroup

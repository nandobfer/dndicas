import { knowledgeInputSchema, PARTY, type KnowledgeInput, type KnowledgeKind, type KnowledgeShown, type KnowledgeStance, type KnowledgeTruth, type MasterKnowledgeDto } from "./knowledge"
import type { JournalMentionDto } from "./types"

/** Como uma pessoa ficou sabendo. */
export interface Discovery {
    how: string
    session: string | null
    by: string[]
}
/** O que o mestre está escrevendo sobre uma informação (DND-142). Módulo puro. */
export interface KnowledgeForm {
    kind: KnowledgeKind
    text: string
    /** Apelido desta entrada ou outra entrada. */
    alias: string | null
    other: Pick<JournalMentionDto, "id" | "kind" | "title"> | null
    shown: KnowledgeShown
    believer: Pick<JournalMentionDto, "id" | "kind" | "title"> | null
    truth: KnowledgeTruth
    npcs: { entry: Pick<JournalMentionDto, "id" | "kind" | "title">; stance: KnowledgeStance; note: string }[]
    /** O grupo todo e os jogadores escolhidos. */
    to: string[]
    /** Vale para todos os destinatários enquanto `separate` está desligado. */
    discovery: Discovery
    separate: boolean
    each: Record<string, Discovery>
}

export const NO_DISCOVERY: Discovery = { how: "", session: null, by: [] }
const sameDiscovery = (a: Discovery, b: Discovery) => a.how === b.how && a.session === b.session && [...a.by].sort().join() === [...b.by].sort().join()

export const emptyKnowledge = (over: Partial<KnowledgeForm> = {}): KnowledgeForm => ({ kind: "fact", text: "", alias: null, other: null, shown: "confirmed", believer: null, truth: "unknown", npcs: [], to: [], discovery: NO_DISCOVERY, separate: false, each: {}, ...over })

export function knowledgeForm(item: MasterKnowledgeDto): KnowledgeForm {
    const each = Object.fromEntries(item.grants.map(({ to, how, session, by }) => [to, { how, session: session?.id ?? null, by }]))
    const all = Object.values(each)
    const discovery = all[0] ?? NO_DISCOVERY
    return emptyKnowledge({
        kind: item.kind,
        text: item.text,
        alias: item.identity && "alias" in item.identity ? item.identity.alias : null,
        other: item.identity && "entryId" in item.identity ? { id: item.identity.entryId, kind: "character", title: item.identityName ?? "Entrada removida" } : null,
        shown: item.shown,
        believer: item.believer,
        truth: item.truth,
        npcs: item.npcs,
        to: item.grants.map(({ to }) => to),
        discovery,
        separate: all.some((row) => !sameDiscovery(row, discovery)),
        each,
    })
}

/** O que será enviado, ou o que falta. */
export function knowledgeInput(form: KnowledgeForm): { input: KnowledgeInput; error: null } | { input: null; error: string } {
    const parsed = knowledgeInputSchema.safeParse({
        kind: form.kind,
        text: form.text,
        identity: form.kind !== "identity" ? null : form.alias ? { alias: form.alias } : form.other ? { entryId: form.other.id, name: form.other.title } : null,
        shown: form.shown,
        believerId: form.shown === "belief" ? (form.believer?.id ?? null) : null,
        truth: form.truth,
        npcs: form.npcs.map(({ entry, stance, note }) => ({ entryId: entry.id, stance, note })),
        grants: form.to.map((to) => ({ to, ...(form.separate ? (form.each[to] ?? form.discovery) : form.discovery) })),
    })
    return parsed.success ? { input: parsed.data, error: null } : { input: null, error: parsed.error.issues[0]?.message ?? "Confira os dados." }
}

export const recipientName = (to: string, members: readonly { memberId: string; name: string }[]) => (to === PARTY ? "Grupo todo" : (members.find((member) => member.memberId === to)?.name ?? "Jogador"))

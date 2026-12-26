import type { ConclusionSection } from "./constants"
import type { ConclusionAudience, ConclusionSubject } from "./schema"
import type { ConclusionItemDto, ConclusionSourceDto } from "./types"

/** Regras puras do desfecho (DND-173). */

interface Written {
    section: ConclusionSection
    subject: ConclusionSubject | null
    title: string
    body: string
}
/** Um resumo final, um destino por NPC e um epílogo por personagem. Consequências e momentos podem ser vários. */
export const slotOf = ({ section, subject }: Pick<Written, "section" | "subject">): string | null => (section === "summary" ? section : subject ? `${section}:${subject.id}` : null)
const textKey = ({ section, subject, title, body }: Written) => [section, subject?.id ?? "", title.trim(), body.trim()].join("\n")

interface Existing extends Written {
    _id: string
    origin: "master" | "ai"
    status: "draft" | "discarded" | "published"
    edited: boolean
}
/** Sugestão em que o mestre não mexeu: é a única coisa que uma nova rodada troca. */
export const untouched = (item: Pick<Existing, "origin" | "status" | "edited">) => item.origin === "ai" && item.status === "draft" && !item.edited

/** Ainda não publicado, ou com a entrada excluída no Diário: é do mestre, e pode ser corrigido ou publicado. */
export const isDraft = ({ status }: Pick<ConclusionItemDto, "status">) => status === "draft" || status === "withdrawn"

/** O que sai e o que entra com as sugestões novas. O que o mestre escreveu, corrigiu ou publicou guarda o lugar; o que ele descartou não volta igual. */
export function mergeProposals<T extends Written>(existing: readonly Existing[], proposed: readonly T[]): { remove: string[]; add: T[] } {
    const kept = existing.filter((item) => !untouched(item))
    const taken = new Set(kept.flatMap((item) => (item.status === "discarded" ? [] : (slotOf(item) ?? []))))
    const known = new Set(kept.map(textKey))
    const add: T[] = []
    for (const row of proposed) {
        const slot = slotOf(row)
        if ((slot && taken.has(slot)) || known.has(textKey(row))) continue
        if (slot) taken.add(slot)
        known.add(textKey(row))
        add.push(row)
    }
    return { remove: existing.filter(untouched).map((item) => item._id), add }
}

export const readsAudience = (audience: { mode: "master" | "party" | "members"; memberIds: readonly string[] }, memberId: string) => audience.mode === "party" || (audience.mode === "members" && audience.memberIds.includes(memberId))

/** Para quem o texto é sugerido: o epílogo, ao jogador do personagem; o resto, ao grupo. O mestre confirma sempre. */
export const suggestedAudience = ({ section, subject }: Pick<ConclusionItemDto, "section" | "subject">, players: readonly { id: string }[]): ConclusionAudience | null => {
    if (section !== "epilogue") return players.length ? { mode: "party", memberIds: [] } : null
    const memberId = subject?.memberId
    return memberId && players.some((player) => player.id === memberId) ? { mode: "members", memberIds: [memberId] } : null
}

export interface PublishPlan {
    item: Pick<ConclusionItemDto, "id" | "title" | "sources">
    audience: ConclusionAudience
}
/** A confirmação, por pessoa: o que cada uma passa a ler. */
export const readingByPlayer = <T extends PublishPlan>(plans: readonly T[], players: readonly { id: string; name: string }[]) =>
    players.flatMap((player) => {
        const rows = plans.filter(({ audience }) => readsAudience(audience, player.id))
        return rows.length ? [{ player, plans: rows }] : []
    })

/** Origens do Diário que algum destinatário ainda não lê: o texto pode contar um segredo a ele. */
export function hiddenSources({ item, audience }: PublishPlan, players: readonly { id: string; name: string }[]): { source: ConclusionSourceDto; players: string[] }[] {
    const seen = new Map<string, ConclusionSourceDto>()
    for (const source of item.sources) if (source.readers) seen.set(source.id, source)
    return [...seen.values()].flatMap((source) => {
        const unaware = players.filter((player) => readsAudience(audience, player.id) && !readsAudience(source.readers!, player.id))
        return unaware.length ? [{ source, players: unaware.map((player) => player.name) }] : []
    })
}
/** Baseado também em resumo, anotação ou análise de sessão, que só o mestre tem. */
export const fromMasterNotes = (item: Pick<ConclusionItemDto, "sources">) => item.sources.some((source) => !source.readers)

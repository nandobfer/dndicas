import type { OpexFocusInput } from "@/features/opex-agent/focus"
import type { OpexJournalRefs } from "@/features/opex-agent/server/journal-refs"
import type { OpexServerScope } from "@/features/opex-agent/server/scope"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Tokens, type Row } from "../../models/tokens"
import { planDocOf } from "../chapters/round"
import { journalViewerOf } from "../journal/agent-refs"
import { journalVisibilityFilter } from "../journal/visibility"
import { contentOf } from "../plan/plan"

/**
 * O que a pessoa tem aberto na tela, conferido (DND-144). Sessão, cena e tokens são do mestre; o jogador só leva entradas do diário que ele
 * lê. O que não existe, é de outra campanha ou está escondido é ignorado, e o modelo fica sabendo só que algo foi ignorado.
 */
export async function focusNote(scope: OpexServerScope, focus: OpexFocusInput, refs: OpexJournalRefs): Promise<string | null> {
    if (!focus.length) return null
    const viewer = await journalViewerOf(scope).catch(() => null)
    if (!viewer) return null
    const { campaignId, owner } = viewer
    const ids = (kind: OpexFocusInput[number]["kind"]) => [...new Set(focus.flatMap((item) => (item.kind === kind ? [item.id] : [])))]
    const [places, entryIds, tokenIds] = [[...ids("session"), ...ids("scene")], ids("entry"), ids("token")]
    const [plan, entries, tokens] = await Promise.all([
        owner && places.length ? planDocOf(campaignId) : null,
        entryIds.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entryIds } }).select({ kind: 1, [owner ? "draft.title" : "publication.title"]: 1 }).lean<Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication">[]>() : [],
        owner && tokenIds.length ? Tokens.find({ campaignId, id: { $in: tokenIds } }).select("id live draft").lean<Row[]>() : [],
    ])
    const nodes = plan ? contentOf(plan).nodes : []
    const quote = (text: string) => JSON.stringify(text.slice(0, 160))
    const lines = [
        ...places.flatMap((id) => {
            const node = nodes.find((row) => row.id === id && (row.kind === "session" || row.kind === "scene"))
            return node ? [`${node.kind === "scene" ? "cena do roteiro" : "sessão"} ${quote(node.title)} (${node.kind === "scene" ? "cena" : "sessao"} ${id})`] : []
        }),
        ...entries.map((row) => `entrada do diário ${quote((owner ? row.draft?.title : row.publication?.title) ?? "")} (${JOURNAL_ENTRY_KIND_LABELS[row.kind]}, id ${row._id}, link ${entryLink(row.kind, String(row._id))})`),
        ...tokens.flatMap((row) => {
            const token = row.live ?? row.draft
            return token ? [`token ${quote(token.name)} na mesa`] : []
        }),
    ]
    refs.campaigns.add(campaignId)
    // A resposta de um jogador depende de ele continuar vendo a entrada.
    if (!owner) entries.forEach((row) => refs.entries.add(String(row._id)))
    const ignored = places.length + entryIds.length + tokenIds.length - lines.length
    return [lines.length ? `Aberto na tela agora: ${lines.join("; ")}.` : "", ignored > 0 ? "Parte do que estava aberto na tela não está disponível e foi ignorada." : ""].filter(Boolean).join(" ") || null
}

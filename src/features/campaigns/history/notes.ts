import { bareWhen } from "./chronology"
import { EMPTY_CONTENT, type HistoryContent, type HistoryItem, type HistorySide, type HistorySource } from "./types"

/**
 * Notas que deixaram de ser compartilhadas (DND-145): o que a proposta tirou delas, com a citação encontrada ou não, some da leitura e não é
 * aprovado até as fontes serem lidas de novo. O que já entrou na campanha é do mestre e fica, sem a citação. Módulo puro.
 */
type Part = Pick<HistoryItem, "machine" | "sources">
type Notes = ReadonlySet<string>

export const HIDDEN_TITLE = "Nota indisponível"
/** Fim do texto de um item que conta os dois lados de uma contradição: a versão que o mestre escolheu. */
export const CHOSEN_VERSION = /\n*Versão que vale: [^\n]*$/

const sourcesIn = ({ machine, sources }: Part) => [...sources, ...(machine.book?.sources ?? []), ...(machine.sides ?? []).flatMap((side) => side.sources)]
const isGone = (source: HistorySource, gone: Notes) => source.kind === "note" && gone.has(source.id)
const notesOf = (part: Part) => [...(part.machine.notes ?? []), ...(part.machine.sides ?? []).flatMap((side) => side.notes ?? []), ...sourcesIn(part).flatMap((source) => (source.kind === "note" ? [source.id] : []))]
const cites = (part: Part, gone: Notes) => notesOf(part).some((id) => gone.has(id))
export const notesIn = (items: readonly HistoryItem[]) => [...new Set(items.flatMap((item) => [item, ...(item.update ? [item.update] : [])]).flatMap((part) => [...notesOf(part), ...(part.machine.sessionNotes ?? [])]))]
/** O acontecimento não veio da nota, mas a ligação dele com a partida, sim. */
const placedBy = ({ machine }: Part, gone: Notes) => machine.session !== null && (machine.sessionNotes ?? []).some((id) => gone.has(id))
const placeless = (machine: HistoryContent): HistoryContent => ({ ...machine, session: null, sessionNotes: [], reason: machine.reason || "As fontes não dizem em que sessão foi." })
const unplaced = (item: HistoryItem): HistoryItem => ({ ...item, certainty: item.certainty === "confirmed" ? "inferred" : item.certainty, machine: placeless(item.machine) })
/** A sessão que o mestre escolheu continua valendo na atualização: a ligação sugerida pela nota não chega a ser usada. */
const updateGone = ({ update, edit }: HistoryItem, gone: Notes) => update !== null && (cites(update, gone) || (placedBy(update, gone) && edit?.session === undefined))
/** A atualização sem o que só uma nota indisponível dizia: nada, se o conteúdo ou a sessão que valeria dependem dela; sem a sessão sugerida, se o mestre já escolheu outra. */
export function updateWithout(item: HistoryItem, gone: Notes): HistoryItem["update"] {
    const { update } = item
    if (!update || updateGone(item, gone)) return null
    return placedBy(update, gone) ? { ...update, machine: placeless(update.machine) } : update
}

const fromNotes = ({ notes, sources }: HistorySide, gone: Notes) => (notes ?? []).some((id) => gone.has(id)) || sources.some((source) => isGone(source, gone))
/** O item não cita a nota, mas o texto dele termina com a versão que veio dela. */
const borrows = (item: HistoryItem, items: readonly HistoryItem[], gone: Notes) =>
    CHOSEN_VERSION.test(item.edit?.text ?? "") &&
    items.some(({ kind, choice, machine: { sides } }) => kind === "contradiction" && (choice === "a" || choice === "b") && sides?.some((side) => side.item === item.id) && fromNotes(sides[choice === "a" ? 0 : 1], gone))
const withoutVersion = (item: HistoryItem): HistoryItem => ({ ...item, edit: { ...item.edit, text: item.edit!.text!.replace(CHOSEN_VERSION, "") } })

/** O que falta decidir depende de uma nota que o mestre não pode mais ler: só uma leitura nova resolve. A sessão que ele mesmo escolheu não depende. */
export const lostNote = (item: HistoryItem, items: readonly HistoryItem[], gone: Notes) => (item.update ? updateGone(item, gone) : !item.applied && (cites(item, gone) || borrows(item, items, gone) || (placedBy(item, gone) && item.edit?.session === undefined)))

/** O item como o mestre pode lê-lo agora. */
export function veilNotes(item: HistoryItem, items: readonly HistoryItem[], gone: Notes): HistoryItem {
    if (!gone.size) return item
    const keep = (sources: readonly HistorySource[]) => sources.filter((source) => !isGone(source, gone))
    const next: HistoryItem = { ...item, sources: keep(item.sources), update: updateWithout(item, gone), alerts: lostNote(item, items, gone) && !item.applied ? [...item.alerts, "hidden"] : item.alerts }
    if (item.applied) return next
    if (!cites(item, gone)) {
        const placed = placedBy(item, gone) ? unplaced(next) : next
        return borrows(item, items, gone) ? withoutVersion(placed) : placed
    }
    const { order, play, session: placed, node, entity, sides } = item.machine
    const session = placedBy(item, gone) ? null : placed
    const blank = (at: 0 | 1) => ({ item: sides![at].item, text: "", sources: [] })
    // Os lados continuam apontando os itens: a contradição ainda segura a aprovação deles.
    return { ...next, edit: null, options: [], machine: { ...EMPTY_CONTENT, title: HIDDEN_TITLE, order, play, session, node, entity, when: item.kind === "session" ? { precision: "unknown", text: "" } : null, sides: sides && [blank(0), blank(1)] } }
}

/** Escolhas do mestre que não repetem o que a nota dizia: continuam valendo se outra fonte ainda contar o item. Da data fica só ela, sem o texto em volta. */
const DECISIONS: readonly (keyof HistoryContent)[] = ["session", "involved", "node", "entity", "when", "at", "order"]
function decisionsOf(edit: HistoryItem["edit"]): HistoryItem["edit"] {
    const kept: Partial<HistoryContent> = Object.fromEntries(Object.entries(edit ?? {}).filter(([key]) => DECISIONS.includes(key as keyof HistoryContent)))
    if (kept.when) kept.when = bareWhen(kept.when)
    return Object.keys(kept).length ? kept : null
}

/** Antes de uma rodada nova: sai o que foi escrito ou respondido em cima da nota, e ficam as outras escolhas do mestre. `lost`: o que só fica se as outras fontes ainda o contarem. */
export function forgetNotes(items: readonly HistoryItem[], gone: Notes): { items: HistoryItem[]; lost: ReadonlySet<string> } {
    const lost = new Set<string>()
    if (!gone.size) return { items: [...items], lost }
    return {
        lost,
        items: items.map((item): HistoryItem => {
            const update = updateWithout(item, gone)
            const now = update === item.update ? item : { ...item, update, revision: item.revision + 1 }
            if (item.applied || item.status === "rejected") return now
            if (!cites(item, gone)) {
                const placed = placedBy(item, gone) ? unplaced(now) : now
                const next = borrows(item, items, gone) ? withoutVersion(placed) : placed
                // Quem confirmar pelo que via antes precisa receber o conflito, mesmo que a rodada não mexa em mais nada do item.
                return next === now ? now : { ...next, revision: item.revision + 1 }
            }
            lost.add(item.id)
            return { ...now, edit: decisionsOf(item.edit), ...(item.kind === "contradiction" ? { status: "pending" as const, choice: null, update: null } : {}) }
        }),
    }
}

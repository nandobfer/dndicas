import { EMPTY_CONTENT, type HistoryItem, type HistorySource } from "./types"

/**
 * Notas que deixaram de ser compartilhadas (DND-145): o que a proposta tirou delas some da leitura e não é aprovado até as fontes serem
 * lidas de novo. O que já entrou na campanha é do mestre e fica, sem a citação. Módulo puro.
 */
type Part = Pick<HistoryItem, "machine" | "sources">
type Notes = ReadonlySet<string>

export const HIDDEN_TITLE = "Nota indisponível"
/** Fim do texto de um item que conta os dois lados de uma contradição: a versão que o mestre escolheu. */
export const CHOSEN_VERSION = /\n*Versão que vale: [^\n]*$/

const sourcesIn = ({ machine, sources }: Part) => [...sources, ...(machine.book?.sources ?? []), ...(machine.sides ?? []).flatMap((side) => side.sources)]
const isGone = (source: HistorySource, gone: Notes) => source.kind === "note" && gone.has(source.id)
const cites = (part: Part, gone: Notes) => sourcesIn(part).some((source) => isGone(source, gone))
export const notesIn = (items: readonly HistoryItem[]) => [...new Set(items.flatMap((item) => [item, ...(item.update ? [item.update] : [])]).flatMap((part) => sourcesIn(part).flatMap((source) => (source.kind === "note" ? [source.id] : []))))]

/** O item não cita a nota, mas o texto dele termina com a versão que veio dela. */
const borrows = (item: HistoryItem, items: readonly HistoryItem[], gone: Notes) =>
    CHOSEN_VERSION.test(item.edit?.text ?? "") &&
    items.some(({ kind, choice, machine: { sides } }) => kind === "contradiction" && (choice === "a" || choice === "b") && sides?.some((side) => side.item === item.id) && sides[choice === "a" ? 0 : 1].sources.some((source) => isGone(source, gone)))
const withoutVersion = (item: HistoryItem): HistoryItem => ({ ...item, edit: { ...item.edit, text: item.edit!.text!.replace(CHOSEN_VERSION, "") } })

/** O que falta decidir depende de uma nota que o mestre não pode mais ler: só uma leitura nova resolve. */
export const lostNote = (item: HistoryItem, items: readonly HistoryItem[], gone: Notes) => (item.update ? cites(item.update, gone) : !item.applied && (cites(item, gone) || borrows(item, items, gone)))

/** O item como o mestre pode lê-lo agora. */
export function veilNotes(item: HistoryItem, items: readonly HistoryItem[], gone: Notes): HistoryItem {
    if (!gone.size) return item
    const keep = (sources: readonly HistorySource[]) => sources.filter((source) => !isGone(source, gone))
    const next: HistoryItem = { ...item, sources: keep(item.sources), ...(item.update && cites(item.update, gone) ? { update: null } : {}), alerts: lostNote(item, items, gone) && !item.applied ? [...item.alerts, "hidden"] : item.alerts }
    if (item.applied) return next
    if (!cites(item, gone)) return borrows(item, items, gone) ? withoutVersion(next) : next
    const { order, play, session, node, entity, sides } = item.machine
    const blank = (at: 0 | 1) => ({ item: sides![at].item, text: "", sources: [] })
    // Os lados continuam apontando os itens: a contradição ainda segura a aprovação deles.
    return { ...next, edit: null, options: [], machine: { ...EMPTY_CONTENT, title: HIDDEN_TITLE, order, play, session, node, entity, when: item.kind === "session" ? { precision: "unknown", text: "" } : null, sides: sides && [blank(0), blank(1)] } }
}

/** Antes de uma rodada nova: sai o que foi escrito ou respondido em cima da nota. `lost`: o que só fica se as outras fontes ainda o contarem. */
export function forgetNotes(items: readonly HistoryItem[], gone: Notes): { items: HistoryItem[]; lost: ReadonlySet<string> } {
    const lost = new Set<string>()
    if (!gone.size) return { items: [...items], lost }
    return {
        lost,
        items: items.map((item): HistoryItem => {
            const now = item.update && cites(item.update, gone) ? { ...item, update: null, revision: item.revision + 1 } : item
            if (item.applied || item.status === "rejected") return now
            if (!cites(item, gone)) return borrows(item, items, gone) ? withoutVersion(now) : now
            lost.add(item.id)
            return { ...now, edit: null, ...(item.kind === "contradiction" ? { status: "pending" as const, choice: null, update: null } : {}) }
        }),
    }
}

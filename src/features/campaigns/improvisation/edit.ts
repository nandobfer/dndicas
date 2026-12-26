import type { JournalMentionDto } from "../journal/types"
import { IMPROVISATION_LIMITS as L } from "./constants"
import type { ImprovisationEdit, StockRow } from "./schema"
import type { ImprovisationDto } from "./types"

/** Edição do improviso na tela (DND-144). O que o mestre escreveu fica guardado enquanto a página estiver aberta, mesmo com o chat fechado. */
export interface ImprovisationDraft {
    /** Revisão sobre a qual ele começou a escrever. */
    revision: number
    edit: ImprovisationEdit
    /** Nomes do que ele escolheu e que o improviso salvo ainda não cita. */
    picked: JournalMentionDto[]
    names: Record<string, string>
}

export const draftOf = ({ revision, content }: Pick<ImprovisationDto, "revision" | "content">): ImprovisationDraft => ({
    revision,
    edit: {
        title: content.title,
        records: content.records.map(({ id, title, text, secret, stock }) => ({ id, title, text, secret, stock })),
        blocks: content.blocks.map(({ id, content }) => ({ id, content })),
        ...(content.time ? { time: { transition: content.time.transition, consequences: content.time.consequences, steps: content.time.steps.map(({ id, text, minutes }) => ({ id, text, minutes })) } } : {}),
    },
    picked: [],
    names: {},
})

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id).join()
/** O improviso salvo ainda tem os mesmos registros e trechos: dá para salvar por cima. */
export const sameShape = (edit: ImprovisationEdit, { records, blocks, time }: ImprovisationDto["content"]) => ids(edit.records) === ids(records) && ids(edit.blocks) === ids(blocks) && ids(edit.time?.steps ?? []) === ids(time?.steps ?? [])

export const quantityOf = (value: string): number | null => (value.trim() ? Math.min(L.quantity, Math.max(0, Math.trunc(Number(value)) || 0)) : null)
export const emptyStock = (id: string): StockRow => ({ id, name: "", itemId: null, price: "", quantity: null })

const kept = new Map<string, ImprovisationDraft>()
export const keptDraft = (id: string) => kept.get(id) ?? null
const listeners = new Set<() => void>()
export function keepDraft(id: string, draft: ImprovisationDraft | null): void {
    if (draft) kept.set(id, draft)
    else if (!kept.delete(id)) return
    for (const listener of listeners) listener()
}
export const subscribeDrafts = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** A edição enviada foi salva, com o editor aberto ou não: a cópia sai. Se o mestre continuou escrevendo durante o envio, ela fica e parte do que foi salvo. */
export function settleDraft(id: string, sent: ImprovisationEdit, revision: number): void {
    const draft = kept.get(id)
    if (draft) keepDraft(id, draft.edit === sent ? null : { ...draft, revision })
}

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
    },
    picked: [],
    names: {},
})

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id).join()
/** O improviso salvo ainda tem os mesmos registros e trechos: dá para salvar por cima. */
export const sameShape = (edit: ImprovisationEdit, { records, blocks }: ImprovisationDto["content"]) => ids(edit.records) === ids(records) && ids(edit.blocks) === ids(blocks)

export const quantityOf = (value: string): number | null => (value.trim() ? Math.min(L.quantity, Math.max(0, Math.trunc(Number(value)) || 0)) : null)
export const emptyStock = (id: string): StockRow => ({ id, name: "", itemId: null, price: "", quantity: null })

const kept = new Map<string, ImprovisationDraft>()
export const keptDraft = (id: string) => kept.get(id) ?? null
export const keepDraft = (id: string, draft: ImprovisationDraft | null) => void (draft ? kept.set(id, draft) : kept.delete(id))

import { useState } from "react"
import { rescued, withUnsaved, type ExitDraft, type ExitField } from "../encounters/unsaved"
import type { AlternativeInput } from "../encounters/schema"
import type { Alternative } from "../encounters/types"

/**
 * O que o mestre digitou nas saídas e ainda não foi gravado, por saída (DND-177). Vive na tela do encontro, fora da linha e da aba: a IA
 * pode trocar a sugestão no meio da digitação, e a linha sozinha levaria o texto junto.
 */
export function useExitDrafts(alternatives: readonly Alternative[]) {
    const [drafts, change] = useState<ReadonlyMap<string, ExitDraft>>(new Map())
    const [keeping, hold] = useState<string | null>(null)
    const without = (all: ReadonlyMap<string, ExitDraft>, id: string) => new Map([...all].filter(([key]) => key !== id))
    return {
        rows: withUnsaved(alternatives, drafts),
        textOf: (id: string, field: ExitField) => drafts.get(id)?.text[field],
        /** `saved`: o que está gravado neste campo. Igual a ele, não há o que guardar, a não ser que a saída já tenha sido trocada. */
        write: (row: Alternative, field: ExitField, text: string, saved: string) =>
            change((all) => {
                const now = all.get(row.id)
                const gone = !alternatives.some(({ id }) => id === row.id)
                if (!gone && text.trim() === saved) {
                    if (now?.text[field] === undefined) return all
                    const { [field]: _, ...rest } = now.text
                    return Object.keys(rest).length ? new Map(all).set(row.id, { ...now, text: rest }) : without(all, row.id)
                }
                return new Map(all).set(row.id, { row, order: gone && now ? now.order : alternatives.map(({ id }) => id), text: { ...now?.text, [field]: text } })
            }),
        /** A gravação valeu. O que foi digitado depois dela continua guardado. */
        saved: (id: string, field: ExitField, text: string) =>
            change((all) => {
                const now = all.get(id)
                if (now?.text[field]?.trim() !== text) return all
                const { [field]: _, ...rest } = now.text
                return Object.keys(rest).length ? new Map(all).set(id, { ...now, text: rest }) : without(all, id)
            }),
        /** A saída que está sendo gravada como nova. O texto dela não muda até a resposta: o que viesse depois do envio se perderia. */
        keeping,
        /** Grava a saída que sumiu, com o texto digitado, como uma nova. Se a gravação falhar, o texto continua guardado. */
        keep: async (id: string, as: string, waves: readonly { id: string }[], save: (alternative: AlternativeInput) => Promise<boolean>) => {
            const draft = drafts.get(id)
            if (!draft || keeping) return false
            hold(id)
            try {
                const ok = await save(rescued(draft, as, waves))
                if (ok) change((all) => without(all, id))
                return ok
            } finally {
                hold(null)
            }
        },
        forget: (id: string) => change((all) => (all.has(id) ? without(all, id) : all)),
    }
}
export type ExitDrafts = ReturnType<typeof useExitDrafts>

"use client"

import { createContext, useContext } from "react"
import type { ReconcileActions } from "../../../../hooks/useReconciliation"
import type { ReconcileDto, ReconcileTargetDto } from "../../../../reconcile/dto"
import type { Fields } from "../../../../reconcile/patch"
import type { PickedEntry } from "../../../journal/EntryPicker"
import type { CauseInfo } from "../../../../reconcile/types"

/** O texto que o mestre está escrevendo para um item. Fica fora do cartão: trocar de escopo ou perder um conflito não o apaga. */
export interface AdjustDraft {
    /** Só o que ele digitou. */
    fields: Fields
    /** O que a proposta trouxe e ele não tocou. Vale enquanto o campo continuar como em `base`. */
    proposed: Fields
    /** O item como estava quando ele começou. */
    base: Fields
    /** Quem ele escolheu e a tela ainda não conhece, por id. */
    names?: Readonly<Record<string, PickedEntry>>
}
export interface ReconcileScreen {
    dto: ReconcileDto
    actions: ReconcileActions
    /** Campanha ativa, com o mestre no controle. */
    editable: boolean
    /** A IA está escrevendo: nada novo pode ser pedido a ela, mas decidir continua liberado. */
    running: boolean
    causes: ReadonlyMap<string, CauseInfo>
    targets: ReadonlyMap<string, ReconcileTargetDto>
    drafts: ReadonlyMap<string, AdjustDraft>
    setDraft: (id: string, draft: AdjustDraft | null) => void
}
const Context = createContext<ReconcileScreen | null>(null)
export const ReconcileProvider = Context.Provider
export function useReconcile() {
    const value = useContext(Context)
    if (!value) throw new Error("Fora da tela de ajustes")
    return value
}

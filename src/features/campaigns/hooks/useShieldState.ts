"use client"

import { useCallback, useEffect, useState } from "react"
import type { WindowLayout } from "@/components/ui/glass-window-bounds"
import { NOTE_KINDS, type NoteKind } from "../play/constants"
import type { TimeAction } from "../improvisation/time"
import type { PlayNote } from "../play/types"

export const SHIELD_TABS = ["resume", "scenes", "cast", "handouts", "log"] as const
export type ShieldTab = (typeof SHIELD_TABS)[number]
/** Correção de um registro ainda não salva, com a revisão que o mestre leu ao começar. */
export type NoteEdit = PlayNote & { playId: string }
/** O que o mestre está olhando. Consultar não muda nada na partida nem na mesa. */
export interface ShieldState {
    open: boolean
    tab: ShieldTab
    /** Partida ou sessão escolhida; sem as duas, a partida aberta ou a próxima sessão. */
    playId: string | null
    sessionId: string | null
    sceneId: string | null
    /** Texto do campo rápido ainda não registrado. */
    draft: { kind: NoteKind; text: string }
    /** Fora da lista de registros: a correção continua aqui se outra janela excluir o registro. */
    edits: NoteEdit[]
    /** Abre o menu de improviso já neste pedido, uma vez. Não volta ao recarregar. */
    improvise?: TimeAction | null
    layout?: WindowLayout
}
const START: ShieldState = { open: false, tab: "resume", playId: null, sessionId: null, sceneId: null, draft: { kind: "fact", text: "" }, edits: [] }

const validEdit = (edit: NoteEdit) => [edit?.id, edit?.playId, edit?.text].every((value) => typeof value === "string") && NOTE_KINDS.includes(edit.kind) && Number.isFinite(edit.at) && Number.isFinite(edit.revision)

function read(key: string): ShieldState {
    try {
        const { draft, ...value } = { ...START, ...(JSON.parse(sessionStorage.getItem(key) ?? "{}") as Partial<ShieldState>) }
        const { position, maximized } = value.layout ?? {}
        const text = (id: unknown) => (typeof id === "string" ? id : null)
        return {
            open: value.open === true,
            tab: SHIELD_TABS.includes(value.tab) ? value.tab : START.tab,
            playId: text(value.playId),
            sessionId: text(value.sessionId),
            sceneId: text(value.sceneId),
            draft: NOTE_KINDS.includes(draft?.kind) && typeof draft.text === "string" ? draft : START.draft,
            edits: Array.isArray(value.edits) ? value.edits.filter(validEdit) : [],
            ...(Number.isFinite(position?.x) && Number.isFinite(position?.y) && typeof maximized === "boolean" ? { layout: value.layout } : {}),
        }
    } catch {
        return START
    }
}

const keyOf = (userId: string, campaignId: string) => `campaigns:shield:${userId}:${campaignId}`

/** Deixa o escudo aberto nesta sessão para quando a mesa carregar. Não começa partida. */
export function rememberShield(userId: string, campaignId: string, sessionId: string) {
    const key = keyOf(userId, campaignId)
    try {
        sessionStorage.setItem(key, JSON.stringify({ ...read(key), open: true, playId: null, sessionId, sceneId: null }))
    } catch {
        // Sem armazenamento, o mestre abre o escudo e escolhe a sessão.
    }
}

/** Onde o mestre estava no escudo, guardado nesta aba do navegador: recarregar a página devolve a mesma cena e o mesmo rascunho. */
export function useShieldState(userId: string, campaignId: string) {
    const key = keyOf(userId, campaignId)
    const [state, set] = useState(() => read(key))
    useEffect(() => {
        try {
            sessionStorage.setItem(key, JSON.stringify(state))
        } catch {
            // Sem armazenamento, vale só enquanto a mesa estiver aberta.
        }
    }, [key, state])
    return [state, useCallback((next: Partial<ShieldState>) => set((now) => ({ ...now, ...next })), [])] as const
}
export type SetShield = ReturnType<typeof useShieldState>[1]

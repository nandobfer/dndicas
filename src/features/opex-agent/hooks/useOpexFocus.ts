"use client"

import { useEffect, useId, useSyncExternalStore } from "react"
import { focusKey, mergeFocus, type OpexFocusItem } from "../focus"

/**
 * O que está aberto ou selecionado na campanha (DND-144). Cada parte da tela publica o seu e o chat, que vive fora dela, lê a soma. Some
 * junto com quem publicou: trocar de cena, fechar a janela ou sair da campanha não deixa foco antigo para a próxima mensagem.
 */
interface Source {
    campaignId: string
    items: readonly OpexFocusItem[]
}
const NONE: readonly OpexFocusItem[] = []
const sources = new Map<string, Source>()
const listeners = new Set<() => void>()
const merged = new Map<string, readonly OpexFocusItem[]>()
let dismissed: ReadonlySet<string> = new Set()

function changed() {
    // O que saiu da tela volta a valer quando for aberto de novo.
    const present = new Set([...sources.values()].flatMap((source) => source.items.map(focusKey)))
    dismissed = new Set([...dismissed].filter((key) => present.has(key)))
    merged.clear()
    for (const listener of listeners) listener()
}
function drop(id: string) {
    if (sources.delete(id)) changed()
}
function read(campaignId: string | null): readonly OpexFocusItem[] {
    if (!campaignId) return NONE
    const known = merged.get(campaignId)
    if (known) return known
    const items = mergeFocus([...sources.values()].flatMap((source) => (source.campaignId === campaignId ? [source.items] : [])), dismissed)
    const value = items.length ? items : NONE
    merged.set(campaignId, value)
    return value
}
const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** Publica o foco desta parte da tela enquanto ela estiver montada. */
export function useProvideOpexFocus(campaignId: string | null, items: readonly OpexFocusItem[]): void {
    const id = useId()
    const key = JSON.stringify(items)
    useEffect(() => {
        const next = JSON.parse(key) as OpexFocusItem[]
        if (!campaignId || !next.length) return drop(id)
        sources.set(id, { campaignId, items: next })
        changed()
    }, [id, campaignId, key])
    useEffect(() => () => drop(id), [id])
}

/** O foco da campanha aberta, sem o que a pessoa tirou. */
export const useOpexFocus = (campaignId: string | null) =>
    useSyncExternalStore(
        subscribe,
        () => read(campaignId),
        () => NONE,
    )

export function dismissOpexFocus(item: Pick<OpexFocusItem, "kind" | "id">): void {
    dismissed = new Set([...dismissed, focusKey(item)])
    changed()
}

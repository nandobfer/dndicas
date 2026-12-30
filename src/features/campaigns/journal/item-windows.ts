import { useSyncExternalStore } from "react"
import type { CampaignJournalTarget } from "./links"

/** Itens do Diário abertos na mesa do aplicativo, onde podem ser destacados. Fora dela, são janelas comuns do site. */
export type JournalItem = { id: string; campaignId: string; key: string; target: CampaignJournalTarget; /** Muda quando alguém pede o item de novo. */ attention: number }

let items: readonly JournalItem[] = []
const listeners = new Set<() => void>()
const change = (next: readonly JournalItem[]) => {
    items = next
    listeners.forEach((listener) => listener())
}
const none: readonly JournalItem[] = []

export const isJournalItemOpen = (id: string) => items.some((item) => item.id === id)
export function openJournalItem(item: Omit<JournalItem, "attention">) {
    if (isJournalItemOpen(item.id)) change(items.map((open) => (open.id === item.id ? { ...open, attention: open.attention + 1 } : open)))
    else change([...items, { ...item, attention: 0 }])
}
export const closeJournalItem = (id: string) => change(items.filter((item) => item.id !== id))
export const closeJournalItems = (campaignId: string) => {
    if (items.some((item) => item.campaignId === campaignId)) change(items.filter((item) => item.campaignId !== campaignId))
}
export const useJournalItems = () =>
    useSyncExternalStore(
        (listener) => {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
        () => items,
        () => none,
    )

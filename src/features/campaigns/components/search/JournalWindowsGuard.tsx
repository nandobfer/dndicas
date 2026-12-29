"use client"

import { cloneElement, isValidElement, useEffect, useLayoutEffect, useRef } from "react"
import { useWindows } from "@/core/context/window-context"
import { isDetached } from "@/features/desktop/windows/coordinator"
import { useRestoredWindows } from "@/features/desktop/windows/useDetachable"
import { journalTargetOf, JournalWindowContent, useJournalWindows, type JournalWindowProps } from "../../hooks/useJournalWindows"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"

/** Mantém os títulos da barra sob as mesmas regras de acesso que os itens abertos. */
export function JournalWindowsGuard({ campaignId }: { campaignId: string }) {
    const { windows, removeWindow, toggleMinimize } = useWindows()
    const items = windows.flatMap(({ content, id, isMinimized, detach }) =>
        isValidElement<JournalWindowProps>(content) && content.type === JournalWindowContent && content.props.campaignId === campaignId
            ? [{ id, content, isMinimized, detach }] : [])
    const open = useJournalWindows(campaignId)
    // O acesso é conferido de novo por quem carrega o item.
    useRestoredWindows("journal-item", true, (key) => {
        const target = journalTargetOf(key)
        if (target) open(target)
        return Boolean(target)
    })
    const current = useRef(items)
    useLayoutEffect(() => () => current.current.forEach(({ id }) => removeWindow(id)), [campaignId, removeWindow])
    useLayoutEffect(() => { current.current = items })
    useEffect(() => {
        const hide = () => {
            for (const item of current.current) if (!item.isMinimized && !(item.detach && isDetached(item.detach.key))) toggleMinimize(item.id)
        }
        const stopToken = onTokenPlacing(campaignId, hide)
        const stopPreparation = onOpenPreparation((request) => {
            if (request.campaignId === campaignId) hide()
        })
        return () => { stopToken(); stopPreparation() }
    }, [campaignId, toggleMinimize])
    return items.map(({ id, content, isMinimized }) => isMinimized ? cloneElement(content, { key: id, minimized: true }) : null)
}

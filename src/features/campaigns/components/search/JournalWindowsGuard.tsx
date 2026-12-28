"use client"

import { cloneElement, isValidElement, useEffect, useLayoutEffect, useRef } from "react"
import { useWindows } from "@/core/context/window-context"
import { JournalWindowContent, type JournalWindowProps } from "../../hooks/useJournalWindows"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"

/** Mantém os títulos da barra sob as mesmas regras de acesso que os itens abertos. */
export function JournalWindowsGuard({ campaignId }: { campaignId: string }) {
    const { windows, removeWindow, toggleMinimize } = useWindows()
    const items = windows.flatMap(({ content, id, isMinimized }) =>
        isValidElement<JournalWindowProps>(content) && content.type === JournalWindowContent && content.props.campaignId === campaignId
            ? [{ id, content, isMinimized }] : [])
    const current = useRef(items)
    useLayoutEffect(() => () => current.current.forEach(({ id }) => removeWindow(id)), [campaignId, removeWindow])
    useLayoutEffect(() => { current.current = items })
    useEffect(() => {
        const hide = () => {
            for (const item of current.current) if (!item.isMinimized) toggleMinimize(item.id)
        }
        const stopToken = onTokenPlacing(campaignId, hide)
        const stopPreparation = onOpenPreparation((request) => {
            if (request.campaignId === campaignId) hide()
        })
        return () => { stopToken(); stopPreparation() }
    }, [campaignId, toggleMinimize])
    return items.map(({ id, content, isMinimized }) => isMinimized ? cloneElement(content, { key: id, minimized: true }) : null)
}

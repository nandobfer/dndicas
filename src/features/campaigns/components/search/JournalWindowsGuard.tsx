"use client"

import { cloneElement, isValidElement, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useWindows } from "@/core/context/window-context"
import { useDesktopWindows } from "@/features/desktop/windows/useDetachable"
import { JournalWindowContent, type JournalWindowProps } from "../../hooks/useJournalWindows"
import { closeJournalItems, useJournalItems } from "../../journal/item-windows"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"

const Items = lazy(() => import("./JournalItemWindows"))

/** Mantém os títulos da barra sob as mesmas regras de acesso que os itens abertos. */
export function JournalWindowsGuard({ campaignId }: { campaignId: string }) {
    const { windows, removeWindow, toggleMinimize } = useWindows()
    const items = windows.flatMap(({ content, id, isMinimized }) =>
        isValidElement<JournalWindowProps>(content) && content.type === JournalWindowContent && content.props.campaignId === campaignId
            ? [{ id, content, isMinimized }] : [])
    const detachable = useJournalItems().filter((item) => item.campaignId === campaignId)
    const pending = useDesktopWindows().pending.filter(({ kind }) => kind === "journal-item")
    const [aside, step] = useState(0)
    const current = useRef(items)
    useLayoutEffect(() => () => {
        current.current.forEach(({ id }) => removeWindow(id))
        closeJournalItems(campaignId)
    }, [campaignId, removeWindow])
    useLayoutEffect(() => { current.current = items })
    useEffect(() => {
        const hide = () => {
            for (const item of current.current) if (!item.isMinimized) toggleMinimize(item.id)
            step((count) => count + 1)
        }
        const stopToken = onTokenPlacing(campaignId, hide)
        const stopPreparation = onOpenPreparation((request) => {
            if (request.campaignId === campaignId) hide()
        })
        return () => { stopToken(); stopPreparation() }
    }, [campaignId, toggleMinimize])
    return (
        <>
            {items.map(({ id, content, isMinimized }) => isMinimized ? cloneElement(content, { key: id, minimized: true }) : null)}
            {(detachable.length > 0 || pending.length > 0) && (
                <Suspense fallback={null}>
                    <Items campaignId={campaignId} items={detachable} pending={pending} aside={aside} />
                </Suspense>
            )}
        </>
    )
}

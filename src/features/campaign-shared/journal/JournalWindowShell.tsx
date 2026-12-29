"use client"

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { BookOpen } from "lucide-react"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { PortalHostContext } from "@/components/ui/portal-host"
import { moveTo } from "@/features/desktop/windows/bridge"
import { CloseGuardContext, type CloseGuard } from "@/features/desktop/windows/close-guard"
import type { WindowTarget } from "@/features/desktop/windows/coordinator"
import { DetachButton } from "@/features/desktop/windows/DetachButton"
import { DesktopWindowsContext, useDesktopWindows, useDetachable, type Detachable } from "@/features/desktop/windows/useDetachable"

export const journalErrorStatus = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status

/** Janela de um diário: tela cheia no celular, centralizada no desktop, com rolagem própria (a mesa por trás não se move). */
export function JournalWindowShell({ open, onOpenChange, detach, attention = 0, children }: { open: boolean; onOpenChange: (open: boolean) => void; detach?: WindowTarget; /** Muda quando alguém pede o diário de novo. */ attention?: number; children: ReactNode }) {
    const inside = useContext(DesktopWindowsContext)
    if (detach && open && inside) return <DetachableJournal detach={detach} attention={attention} close={() => onOpenChange(false)}>{children}</DetachableJournal>
    return <JournalModal open={open} onOpenChange={onOpenChange}>{children}</JournalModal>
}

const HostedJournal = createContext<Detachable | null>(null)
const JOURNAL_TITLE = "Diário da campanha"

/**
 * No aplicativo, o conteúdo fica num elemento próprio, que o diálogo recebe enquanto o diário está na mesa: destacar fecha o
 * diálogo, e não o que a pessoa estava lendo ou escrevendo.
 */
function DetachableJournal({ detach, attention, close, children }: { detach: WindowTarget; attention: number; close: () => void; children: ReactNode }) {
    const place = useRef<HTMLDivElement>(null)
    const guard = useRef<CloseGuard | null>(null)
    const finish = () => {
        journal?.forget()
        close()
    }
    // Os editores do diário perguntam antes pelo que não foi salvo.
    const leave = () => (guard.current ? guard.current(finish) : finish())
    // Recolhido por "Ver como jogador": espera montado, sem cobrir a mesa, até alguém pedir ou a visão acabar.
    const { collapsed } = useDesktopWindows()
    const [tucked, tuck] = useState<number | null>(null)
    if (tucked !== null && (!collapsed || tucked !== attention)) tuck(null)
    const journal = useDetachable(detach, { title: JOURNAL_TITLE, close: leave, onCollapse: () => tuck(attention), home: () => place.current ?? document.body, overlay: true })
    useLayoutEffect(() => {
        if (tucked === null) journal?.reveal()
    }, [tucked]) // eslint-disable-line react-hooks/exhaustive-deps
    if (!journal) return null
    const { host, overlay, detached } = journal
    return (
        <>
            {!detached && tucked === null && (
                <GlassModal open onOpenChange={(open) => !open && leave()}>
                    <GlassModalContent
                        size="full"
                        className={FRAME}
                        bodyClassName="flex min-h-0 flex-1 flex-col p-0"
                        data-testid="journal-window"
                        // O conteúdo está dentro do diálogo na tela, mas não na árvore do React.
                        onInteractOutside={(event) => {
                            const target = event.target
                            if (target instanceof Node && (host.contains(target) || overlay.contains(target))) event.preventDefault()
                        }}
                    >
                        <GlassModalTitle className="sr-only">{JOURNAL_TITLE}</GlassModalTitle>
                        <GlassModalDescription className="sr-only">Conteúdo publicado da campanha.</GlassModalDescription>
                        <JournalPlace place={place} host={host} overlay={overlay} />
                    </GlassModalContent>
                </GlassModal>
            )}
            {createPortal(
                <PortalHostContext.Provider value={overlay}>
                    <HostedJournal.Provider value={journal}>
                        <CloseGuardContext.Provider value={guard}>
                            <div hidden={tucked !== null} className={detached ? "fixed inset-0 flex flex-col" : "contents"}>{children}</div>
                        </CloseGuardContext.Provider>
                    </HostedJournal.Provider>
                </PortalHostContext.Provider>,
                host,
            )}
        </>
    )
}

function JournalPlace({ place, host, overlay }: { place: RefObject<HTMLDivElement | null>; host: HTMLElement; overlay: HTMLElement }) {
    useLayoutEffect(() => {
        const element = place.current!
        // Os menus vêm depois do diálogo, para abrir por cima dele.
        moveTo(new Map<HTMLElement, Element>([[host, element], [overlay, document.body]]))
        // Se o diálogo sair antes, o conteúdo não pode sair junto.
        return () => {
            if (element.contains(host)) document.body.append(host)
        }
    }, [place, host, overlay])
    return <div ref={place} className="contents" />
}

const FRAME = "flex h-[100dvh] max-h-[100dvh] max-w-none flex-col overflow-hidden rounded-none sm:h-[85vh] sm:max-h-[85vh] sm:max-w-6xl sm:rounded-xl"

function JournalModal({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
    return (
        <GlassModal open={open} onOpenChange={onOpenChange}>
            <GlassModalContent
                size="full"
                className={FRAME}
                bodyClassName="flex min-h-0 flex-1 flex-col p-0"
                data-testid="journal-window"
            >
                {children}
            </GlassModalContent>
        </GlassModal>
    )
}

/** Cabeçalho, estados (carregando, 404, erro) e área com rolagem da janela; o diário entrega o título e o corpo. */
export function JournalWindowFrame({ color, title, chips, description, loading, error, onRetry, children }: { color?: string; title: string; chips?: ReactNode; description: string; loading: boolean; error: unknown; onRetry: () => void; children: ReactNode | null }) {
    const hosted = useContext(HostedJournal)
    const heading = (
        <>
            <BookOpen className="h-5 w-5 shrink-0" style={{ color }} aria-hidden />
            <span className="truncate">{title}</span>
        </>
    )
    return (
        <>
            <div className="relative flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-4 py-4 pr-12 sm:px-6">
                {hosted ? <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold leading-none tracking-tight text-white">{heading}</h2> : <GlassModalTitle className="flex min-w-0 items-center gap-2">{heading}</GlassModalTitle>}
                {chips && <span className="flex items-center gap-2">{chips}</span>}
                {hosted ? <span className="ml-auto"><DetachButton window={hosted} title={title} /></span> : <GlassModalDescription className="sr-only">{description}</GlassModalDescription>}
            </div>
            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 custom-scrollbar sm:px-6" data-testid="journal-window-scroll">
                {loading ? (
                    <div className="space-y-6" aria-busy="true" aria-label="Carregando diário">
                        <Skeleton className="h-16 w-full rounded-xl" />
                        <Skeleton className="h-96 w-full rounded-xl" />
                    </div>
                ) : error || !children ? (
                    journalErrorStatus(error) === 404 ? (
                        <EmptyState icon={BookOpen} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." />
                    ) : (
                        <ErrorState title="Não foi possível carregar o diário" onRetry={onRetry} />
                    )
                ) : (
                    children
                )}
            </div>
        </>
    )
}

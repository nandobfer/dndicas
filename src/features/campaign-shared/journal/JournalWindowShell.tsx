"use client"

import type { ReactNode } from "react"
import { BookOpen } from "lucide-react"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"

export const journalErrorStatus = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status

/** Janela de um diário: tela cheia no celular, centralizada no desktop, com rolagem própria (a mesa por trás não se move). */
export function JournalWindowShell({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
    return (
        <GlassModal open={open} onOpenChange={onOpenChange}>
            <GlassModalContent
                size="full"
                className="flex h-[100dvh] max-h-[100dvh] max-w-none flex-col overflow-hidden rounded-none sm:h-[85vh] sm:max-h-[85vh] sm:max-w-6xl sm:rounded-xl"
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
    return (
        <>
            <div className="relative flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-4 py-4 pr-12 sm:px-6">
                <GlassModalTitle className="flex min-w-0 items-center gap-2">
                    <BookOpen className="h-5 w-5 shrink-0" style={{ color }} aria-hidden />
                    <span className="truncate">{title}</span>
                </GlassModalTitle>
                {chips && <span className="flex items-center gap-2">{chips}</span>}
                <GlassModalDescription className="sr-only">{description}</GlassModalDescription>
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

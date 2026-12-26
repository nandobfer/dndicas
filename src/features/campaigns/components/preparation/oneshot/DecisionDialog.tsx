"use client"

import type { ReactNode } from "react"
import { AlertTriangle, ArrowRight, Check, Loader2 } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"

/** Uma decisão do mestre sem sair da Visão geral (DND-174): os números, só o que exige resposta e o caminho para a tela completa. A janela é a mesma enquanto o conteúdo carrega. */
export function DecisionDialog({ title, description, onClose, onClosed, children }: { title: string; description: string; onClose: () => void; /** A janela saiu da tela: hora de dizer para onde vai o foco. */ onClosed: () => void; children: ReactNode }) {
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="xl" data-testid="one-shot-decision" onCloseAutoFocus={onClosed}>
                <GlassModalHeader>
                    <GlassModalTitle>{title}</GlassModalTitle>
                    <GlassModalDescription>{description}</GlassModalDescription>
                </GlassModalHeader>
                {children}
            </GlassModalContent>
        </GlassModal>
    )
}

export function DecisionBody({ pending, disabled, confirmLabel = "Aprovar e continuar", onConfirm, onDetails, onClose, children }: { pending: boolean; disabled: boolean; confirmLabel?: string; onConfirm: () => void; onDetails: () => void; onClose: () => void; children: ReactNode }) {
    return (
        <>
            <div className="mt-4 max-h-[60dvh] space-y-4 overflow-y-auto pr-1 text-sm">{children}</div>
            <GlassModalFooter>
                <Button variant="ghost" className="mr-auto" disabled={pending} onClick={onDetails}>
                    Revisar detalhes <ArrowRight aria-hidden />
                </Button>
                <Button variant="ghost" disabled={pending} onClick={onClose}>
                    Depois
                </Button>
                <Button disabled={pending || disabled} onClick={onConfirm}>
                    <Check aria-hidden /> {confirmLabel}
                </Button>
            </GlassModalFooter>
        </>
    )
}

/** Enquanto a proposta não chega, ou quando ela não abre. */
export function DecisionWaiting({ label, title, query }: { label: string; title: string; query: { isError: boolean; isFetching: boolean; error: unknown; refetch: () => unknown } }) {
    if (query.isError) return <ErrorState card size="sm" title={title} description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
    return (
        <p role="status" className="py-6 text-sm text-white/70">
            <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {label}
        </p>
    )
}

export function Facts({ rows }: { rows: readonly { label: string; value: string | number }[] }) {
    return (
        <dl className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
            {rows.map(({ label, value }) => (
                <div key={label} className="rounded-lg border border-white/10 bg-black/20 px-2.5 py-2">
                    <dt className="text-xs text-white/60">{label}</dt>
                    <dd className="font-semibold tabular-nums text-white">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

export function Warning({ children }: { children: ReactNode }) {
    return (
        <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> <span className="min-w-0">{children}</span>
        </p>
    )
}

"use client"
import { AnimatePresence, motion } from "framer-motion"
import type { LucideIcon } from "lucide-react"
import { EmptyState, type EmptyStateAction } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"

export type PreparationStatus = "loading" | "error" | "empty" | "no-results" | "ready"

export type PreparationMessage = {
    icon?: LucideIcon
    title: string
    description?: string
    action?: EmptyStateAction
    secondaryAction?: EmptyStateAction
}

export type PreparationError = { title: string; description?: string; onRetry?: () => void; retrying?: boolean }

/** Decide o estado de uma lista da Preparação: carregando só sem dados, erro só sem dados, e vazio diferente de "sem resultado". */
export function preparationStatus({
    loading,
    error,
    count,
    filtered,
}: {
    loading: boolean
    error: boolean
    count: number
    filtered: boolean
}): PreparationStatus {
    if (error) return "error"
    if (loading) return "loading"
    if (count) return "ready"
    return filtered ? "no-results" : "empty"
}

/** Troca animada entre carregamento, erro, vazio, sem resultado e conteúdo, sem saltos de leiaute. */
export function PreparationState({
    status,
    loading,
    error,
    empty,
    noResults,
    children,
}: {
    status: PreparationStatus
    loading: React.ReactNode
    error?: PreparationError
    empty?: PreparationMessage
    noResults?: PreparationMessage
    children?: React.ReactNode
}) {
    const message = status === "empty" ? empty : status === "no-results" ? (noResults ?? empty) : undefined
    return (
        <div className="relative min-w-0">
            <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                    key={status}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                    className="min-w-0"
                >
                    {status === "loading" ? (
                        loading
                    ) : status === "error" ? (
                        <ErrorState
                            card
                            size="sm"
                            title={error?.title ?? "Não foi possível carregar."}
                            description={error?.description}
                            onRetry={error?.onRetry}
                            isRetrying={error?.retrying}
                        />
                    ) : message ? (
                        <EmptyState
                            card
                            size="sm"
                            icon={message.icon}
                            title={message.title}
                            description={message.description}
                            action={message.action}
                            secondaryAction={message.secondaryAction}
                        />
                    ) : (
                        children
                    )}
                </motion.div>
            </AnimatePresence>
        </div>
    )
}

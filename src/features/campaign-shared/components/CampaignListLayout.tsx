"use client"

import { motion } from "framer-motion"
import { Plus, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import type { ReactNode } from "react"
export function CampaignListLayout<T extends { id: string }>({
    title,
    description,
    campaigns,
    create,
    renderCard,
    filters,
    archived,
    empty,
    children,
}: {
    title: string
    description: string
    campaigns: { isLoading: boolean; isError: boolean; refetch: () => unknown; data?: T[] }
    create: () => void
    renderCard: (item: T, index: number) => ReactNode
    filters?: ReactNode
    archived?: boolean
    /** No lugar do aviso padrão de lista vazia. */
    empty?: ReactNode
    children: ReactNode
}) {
    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="flex items-center gap-2 text-xl font-bold text-white sm:text-2xl">
                        <Swords className="h-5 w-5 text-primary sm:h-6 sm:w-6" aria-hidden />
                        {title}
                    </h1>
                    <p className="mt-1 text-xs text-white/60 sm:text-sm">{description}</p>
                </div>
                <Button onClick={create}>
                    <Plus aria-hidden /> Nova campanha
                </Button>
            </div>

            {filters}
            {campaigns.isLoading ? (
                <div className="space-y-3" aria-busy="true" aria-label="Carregando campanhas">
                    {[0, 1, 2].map((item) => (
                        <Skeleton key={item} className="h-36 w-full rounded-xl" />
                    ))}
                </div>
            ) : campaigns.isError ? (
                <ErrorState title="Não foi possível carregar suas campanhas" onRetry={() => void campaigns.refetch()} />
            ) : (campaigns.data ?? []).length === 0 ? (
                empty ? (
                    empty
                ) : archived ? (
                    <EmptyState icon={Swords} title="Nenhuma campanha arquivada" description="As campanhas arquivadas ficarão disponíveis para consulta aqui." />
                ) : (
                    <EmptyState
                        icon={Swords}
                        title="Nenhuma campanha por aqui"
                        description="Crie uma campanha ou peça o link de convite a quem já tem uma."
                        actionLabel="Criar campanha"
                        onAction={create}
                    />
                )
            ) : (
                <ul className="space-y-3">{campaigns.data?.map(renderCard)}</ul>
            )}

            {children}
        </motion.div>
    )
}

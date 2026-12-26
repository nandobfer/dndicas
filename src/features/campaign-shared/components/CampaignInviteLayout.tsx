"use client"

import { useRouter } from "next/navigation"
import { motion } from "framer-motion"
import { Loader2, LogIn, Swords, Users } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { apiErrorMessage } from "@/lib/api"
import type { ReactNode } from "react"
export function CampaignInviteLayout<T extends { name: string; ownerName: string; memberCount: number; campaignId: string; alreadyMember: boolean }>({
    preview,
    join,
    routes,
    colorOf,
    badges,
    description,
    details,
    closed,
    notice,
    openLabel = "Abrir campanha",
}: {
    preview: { data?: T; isLoading: boolean; isError: boolean; error: unknown }
    join: { isPending: boolean; mutate: (value: undefined, options: { onSuccess: (result: { campaignId: string }) => void }) => void }
    routes: { list: () => string; detail: (id: string) => string }
    colorOf: (invite: T) => string
    badges: (invite: T) => ReactNode
    description: (invite: T) => ReactNode
    /** O que ajuda a decidir antes de entrar. */
    details?: (invite: T) => ReactNode
    closed?: (invite: T) => string | null
    notice?: (invite: T) => ReactNode
    openLabel?: string
}) {
    const router = useRouter()
    if (preview.isLoading) return <Skeleton className="mx-auto h-72 w-full max-w-xl rounded-xl" aria-label="Carregando convite" />
    if (preview.isError || !preview.data) {
        return (
            <EmptyState
                icon={Swords}
                title="Convite indisponível"
                description={apiErrorMessage(preview.error, "Convite inválido ou expirado. Peça um link novo ao dono da campanha.")}
                actionLabel="Ver minhas campanhas"
                onAction={() => router.push(routes.list())}
            />
        )
    }
    const invite = preview.data
    const color = colorOf(invite)
    const open = () => router.push(routes.detail(invite.campaignId))

    return (
        <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto w-full max-w-xl space-y-5 rounded-xl border border-white/10 p-6 text-center"
            style={{ background: `radial-gradient(circle at 50% 0%, ${color}40, transparent 65%)` }}
        >
            <Swords className="mx-auto h-10 w-10" style={{ color }} aria-hidden />
            <div className="space-y-1">
                <p className="text-sm text-white/60">{invite.ownerName} convidou você para a campanha</p>
                <h1 className="text-2xl font-bold text-white">{invite.name}</h1>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
                {badges(invite)}
                <span className="flex items-center gap-1 text-xs text-white/60">
                    <Users className="h-3.5 w-3.5" aria-hidden /> {invite.memberCount} participante(s)
                </span>
            </div>
            <p className="text-sm text-white/70">{description(invite)}</p>
            {details?.(invite)}
            {invite.alreadyMember ? (
                <Button onClick={open}>{openLabel}</Button>
            ) : closed?.(invite) ? (
                <p role="alert" className="text-sm text-amber-300">
                    {closed?.(invite)}
                </p>
            ) : (
                <>
                    <Button onClick={() => join.mutate(undefined, { onSuccess: ({ campaignId }) => router.push(routes.detail(campaignId)) })} disabled={join.isPending}>
                        {join.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <LogIn aria-hidden />} Entrar na campanha
                    </Button>
                    {notice?.(invite)}
                </>
            )}
        </motion.section>
    )
}

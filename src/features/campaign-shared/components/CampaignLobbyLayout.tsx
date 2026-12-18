"use client"

import { motion } from "framer-motion"
import {
    GlassCard as Card,
    GlassCardContent as CardContent,
    GlassCardDescription as CardDescription,
    GlassCardHeader as CardHeader,
    GlassCardTitle as CardTitle,
} from "@/components/ui/glass-card"
import { Swords, Users } from "lucide-react"
import type { ReactNode } from "react"
export function CampaignLobbyLayout({ back, children }: { back: ReactNode; children: ReactNode }) {
    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
            {back}
            {children}
        </motion.div>
    )
}
export function CampaignHeader({ name, color, badges, children, actions }: { name: string; color: string; badges: ReactNode; children: ReactNode; actions: ReactNode }) {
    return (
        <header
            className="relative overflow-hidden rounded-xl border border-white/10 p-5"
            style={{ background: `radial-gradient(circle at 10% 0%, ${color}40, transparent 60%)`, boxShadow: `inset 3px 0 0 ${color}` }}
        >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-2">
                    <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
                        <Swords className="h-6 w-6 shrink-0" style={{ color }} aria-hidden />
                        <span className="truncate">{name}</span>
                    </h1>
                    <div className="flex flex-wrap items-center gap-1.5">{badges}</div>
                    {children}
                </div>
                <div className="flex flex-wrap gap-2">{actions}</div>
            </div>
        </header>
    )
}
export function CampaignParticipants({ count, description, children, aside }: { count: number; description: string; children: ReactNode; aside: ReactNode }) {
    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <Users className="h-4 w-4 text-primary" aria-hidden /> Participantes ({count})
                    </CardTitle>
                    <CardDescription>{description}</CardDescription>
                </CardHeader>
                <CardContent>
                    <ul className="divide-y divide-white/5" aria-label="Participantes">
                        {children}
                    </ul>
                </CardContent>
            </Card>
            {aside}
        </div>
    )
}
export function CampaignParticipantRow({ children }: { children: ReactNode }) {
    return (
        <motion.li layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-wrap items-center gap-3 py-3">
            {children}
        </motion.li>
    )
}

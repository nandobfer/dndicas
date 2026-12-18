"use client"

import type { ReactNode } from "react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/opex/avatar"
import { cn } from "@/lib/utils"

/** Iniciais do nome (até duas), ou "?" sem nome. */
export const portraitInitials = (name: string) =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("") || "?"

/** Avatar estático (o de sempre): retrato, senão as iniciais. */
export function StaticMemberAvatar({ name, imageUrl, color, className }: { name: string; imageUrl: string | null; color?: string; className?: string }) {
    return (
        <Avatar className={cn("h-8 w-8 border-2 border-background", className)} style={color ? { borderColor: color } : undefined}>
            {imageUrl && <AvatarImage src={imageUrl} alt={name} className="object-cover" />}
            <AvatarFallback className="bg-white/10 text-[11px] text-white/80">{portraitInitials(name)}</AvatarFallback>
        </Avatar>
    )
}

/** Chip com a cor de raridade (borda, fundo translúcido e texto). */
export function RarityChip({ color, children, className }: { color: string; children: ReactNode; className?: string }) {
    return (
        <span
            className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", className)}
            style={{ color, borderColor: `${color}55`, backgroundColor: `${color}1a` }}
        >
            {children}
        </span>
    )
}

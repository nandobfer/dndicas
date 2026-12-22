"use client"

import { Archive, AudioLines, BookOpen, FileText, Globe, Image as ImageIcon, NotebookText, Table2, type LucideIcon } from "lucide-react"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { ACTIVE_VERSIONS, VERSION_STATE_LABELS, type MaterialKind, type VersionState } from "../../../materials/constants"
import { clock } from "../../../materials/references"
import type { VersionDto } from "../../../materials/types"

export const KIND_ICON: Record<MaterialKind, LucideIcon> = { pdf: BookOpen, docx: FileText, text: NotebookText, sheet: Table2, image: ImageIcon, audio: AudioLines, web: Globe, archive: Archive }

const UNITS: Record<MaterialKind, [string, string]> = {
    pdf: ["página", "páginas"],
    docx: ["seção", "seções"],
    text: ["seção", "seções"],
    web: ["seção", "seções"],
    sheet: ["bloco", "blocos"],
    image: ["imagem", "imagens"],
    audio: ["trecho", "trechos"],
    archive: ["arquivo", "arquivos"],
}
export const plural = (n: number, [one, many]: readonly [string, string]) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`

export const STATE_COLOR: Record<VersionState, string> = {
    uploading: rarityColors.rare,
    queued: rarityColors.common,
    reading: rarityColors.rare,
    waiting: rarityColors.legendary,
    ready: rarityColors.uncommon,
    partial: rarityColors.legendary,
    failed: rarityColors.artifact,
    removing: rarityColors.common,
}
export const StateChip = ({ state }: { state: VersionState }) => <RarityChip color={STATE_COLOR[state]}>{VERSION_STATE_LABELS[state]}</RarityChip>

/** "312 páginas · 4 ilegíveis · 3 com falha": o que foi lido, sem esconder o que não foi. */
export function countsText({ kind, state, counts }: VersionDto): string {
    const unit = UNITS[kind]
    if (ACTIVE_VERSIONS.includes(state)) return counts.total ? `${counts.done + counts.unreadable + counts.failed} de ${plural(counts.total, unit)}` : state === "queued" ? "Esperando a vez" : "Abrindo o arquivo"
    if (!counts.total) return ""
    return [
        plural(counts.done, unit),
        counts.ai > 0 && `${counts.ai} por IA`,
        counts.unreadable > 0 && `${counts.unreadable} sem leitura possível`,
        counts.failed > 0 && `${counts.failed} com falha`,
        counts.waiting > 0 && `${counts.waiting} sem ler`,
    ]
        .filter(Boolean)
        .join(" · ")
}

export function pendingText({ pages, seconds }: { pages: number; seconds: number }): string {
    return [pages > 0 && plural(pages, ["página ou imagem", "páginas ou imagens"]), seconds > 0 && `${clock(seconds * 1000)} de áudio`].filter(Boolean).join(" e ")
}

/** Sem preço conhecido, nunca zero. */
export function costText(usd: number | null): string {
    if (usd === null) return "custo indisponível"
    if (usd > 0 && usd < 0.01) return "menos de US$ 0,01"
    return usd.toLocaleString("pt-BR", { style: "currency", currency: "USD" })
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
    return (
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label} className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${value}%` }} />
        </div>
    )
}

export const shortDate = (at: string) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })

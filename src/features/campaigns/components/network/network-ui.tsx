"use client"

import { BookOpen, ClipboardList, Coins, Crown, Feather, Flag, Handshake, KeyRound, Link2, Package, Swords, Users, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { JournalMemberOption } from "../../journal/types"
import { isFaded, KIND_ICONS, KIND_TONES } from "../../journal/entity-visuals"
import { RELATION_TYPE_LABELS, RELATION_TYPES, UNTYPED_RELATION } from "../../journal/relations"
import { natureOf, type linkAudience, type NatureFilter } from "../../network/graph"
import { NETWORK_DETAIL_LABELS, type NetworkLinkDto, type NetworkNodeDto, type NetworkSessionDto } from "../../network/types"
import { playOf } from "../../play/when"

export const NATURES: readonly NatureFilter[] = [...RELATION_TYPES, "none", "detail"]
export const NATURE_LABELS: Record<NatureFilter, string> = { ...RELATION_TYPE_LABELS, none: UNTYPED_RELATION, detail: "Campos da ficha" }
/** A cor nunca é a única pista: o ícone e o texto da natureza vão junto. */
export const NATURE_VISUALS: Record<NatureFilter, { icon: LucideIcon; color: string }> = {
    kinship: { icon: Users, color: "#f9a8d4" },
    alliance: { icon: Handshake, color: "#6ee7b7" },
    rivalry: { icon: Swords, color: "#fca5a5" },
    debt: { icon: Coins, color: "#fcd34d" },
    promise: { icon: Feather, color: "#7dd3fc" },
    possession: { icon: Package, color: "#fdba74" },
    influence: { icon: Crown, color: "#c4b5fd" },
    secret: { icon: KeyRound, color: "#f0abfc" },
    knowledge: { icon: BookOpen, color: "#67e8f9" },
    membership: { icon: Flag, color: "#a5b4fc" },
    none: { icon: Link2, color: "#cbd5e1" },
    detail: { icon: ClipboardList, color: "#94a3b8" },
}

export const natureText = (link: Pick<NetworkLinkDto, "type" | "detail">) => (link.detail ? NETWORK_DETAIL_LABELS[link.detail] : NATURE_LABELS[natureOf(link)])
/** "Dívida: deve cem peças", ou só a descrição quando não há natureza. */
export const linkText = (link: Pick<NetworkLinkDto, "type" | "detail" | "label">) => (link.label && !link.type && !link.detail ? link.label : [natureText(link), link.label].filter(Boolean).join(": "))

export function NatureIcon({ link, className }: { link: Pick<NetworkLinkDto, "type" | "detail">; className?: string }) {
    const { icon: Icon, color } = NATURE_VISUALS[natureOf(link)]
    return <Icon className={cn("size-4 shrink-0", className)} style={{ color }} aria-hidden />
}

/** Retrato do registro ou, sem ele, o ícone do tipo. */
export function NodePortrait({ node, className }: { node: Pick<NetworkNodeDto, "kind" | "portraitUrl" | "status">; className?: string }) {
    const Icon = KIND_ICONS[node.kind]
    const faded = isFaded(node) && "opacity-60 saturate-50"
    return node.portraitUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada
        <img src={node.portraitUrl} alt="" loading="lazy" draggable={false} className={cn("shrink-0 rounded-full border border-white/20 object-cover", faded, className)} />
    ) : (
        <span className={cn("grid shrink-0 place-items-center rounded-full border", KIND_TONES[node.kind], faded, className)}>
            <Icon className="size-1/2" aria-hidden />
        </span>
    )
}

const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
export const sessionText = ({ startedAt, when, title }: NetworkSessionDto) => `${playOf("Sessão", startedAt, when, day)}${title ? ` · ${title}` : ""}`

/** Quem recebe o vínculo, em uma frase. */
export function audienceText({ mode, memberIds }: ReturnType<typeof linkAudience>, members: readonly JournalMemberOption[]): string {
    if (mode === "party") return "O grupo inteiro vê este vínculo."
    const names = members.filter((member) => memberIds.includes(member.memberId)).map((member) => member.name)
    return mode === "members" && names.length ? `Só ${names.join(", ")} ${names.length === 1 ? "vê" : "veem"} este vínculo.` : "Só você vê este vínculo."
}

/** "Dívida: deve cem peças, de Ireena para Strahd". */
export function linkSentence(link: NetworkLinkDto, nameOf: (id: string) => string): string {
    const marks = [link.doubtful && "não confirmada", link.ended && "encerrada", link.hidden && "só mestre"].filter(Boolean)
    return `${linkText(link)}, ${link.mutual ? `entre ${nameOf(link.from)} e ${nameOf(link.to)}` : `de ${nameOf(link.from)} para ${nameOf(link.to)}`}${marks.length ? ` (${marks.join(", ")})` : ""}`
}

const MARK = "rounded-full border px-1.5 py-0.5 text-[11px] font-medium"
export function LinkMarks({ link }: { link: Pick<NetworkLinkDto, "doubtful" | "ended" | "hidden"> }) {
    return (
        <>
            {link.doubtful && <span className={cn(MARK, "border-dashed border-amber-300/50 text-amber-200")}>Não confirmada</span>}
            {link.ended && <span className={cn(MARK, "border-white/20 text-white/60")}>Encerrada</span>}
            {link.hidden && <span className={cn(MARK, "border-violet-300/40 text-violet-200")}>Só mestre</span>}
        </>
    )
}

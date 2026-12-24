import { BookMarked, BookOpen, Gem, KeyRound, MapPin, Scroll, ScrollText, Search, Shield, Swords, UserRound, Users, type LucideIcon } from "lucide-react"
import { JOURNAL_STATUS_LABELS, type JournalEntryKind } from "./constants"
import { entryLink } from "./links"
import type { JournalMentionDto } from "./types"

/** Ícone e cor de cada tipo de entrada: abas, badges, tooltips e cartões usam os mesmos. */
export const KIND_ICONS: Record<JournalEntryKind, LucideIcon> = {
    chapter: BookMarked,
    event: BookOpen,
    character: Users,
    npc: UserRound,
    location: MapPin,
    faction: Shield,
    quest: ScrollText,
    item: Gem,
    relation: BookOpen,
    reference: BookOpen,
    clue: Search,
    secret: KeyRound,
    encounter: Swords,
    document: Scroll,
}

export const KIND_TONES: Record<JournalEntryKind, string> = {
    chapter: "bg-violet-500/10 text-violet-300 border-violet-400/25",
    event: "bg-slate-500/10 text-slate-300 border-slate-400/25",
    character: "bg-sky-500/10 text-sky-300 border-sky-400/25",
    npc: "bg-emerald-500/10 text-emerald-300 border-emerald-400/25",
    location: "bg-teal-500/10 text-teal-300 border-teal-400/25",
    faction: "bg-indigo-500/10 text-indigo-300 border-indigo-400/25",
    quest: "bg-amber-500/10 text-amber-300 border-amber-400/25",
    item: "bg-orange-500/10 text-orange-300 border-orange-400/25",
    relation: "bg-slate-500/10 text-slate-300 border-slate-400/25",
    reference: "bg-slate-500/10 text-slate-300 border-slate-400/25",
    clue: "bg-cyan-500/10 text-cyan-300 border-cyan-400/25",
    secret: "bg-fuchsia-500/10 text-fuchsia-300 border-fuchsia-400/25",
    encounter: "bg-rose-500/10 text-rose-300 border-rose-400/25",
    document: "bg-yellow-500/10 text-yellow-200 border-yellow-400/25",
}

/** Entrada morta, falha ou abandonada: o badge fica apagado, sem riscar o nome. */
export const isFaded = (mention: Pick<JournalMentionDto, "status">) => mention.status === "dead" || mention.status === "failed" || mention.status === "abandoned"

type Named = Pick<JournalMentionDto, "id" | "kind" | "title" | "status" | "portraitUrl">

/**
 * O que distingue homônimos do mesmo tipo: a situação, se for diferente; senão o final do identificador e, se ainda
 * empatar, o identificador inteiro. Quem não tem homônimo não recebe nada além da situação.
 */
export function mentionHints(options: readonly Named[]): string[] {
    const twins = (option: Named) => options.filter((other) => other.id !== option.id && other.kind === option.kind && other.title.toLowerCase() === option.title.toLowerCase())
    return options.map((option) => {
        const status = option.status ? JOURNAL_STATUS_LABELS[option.status] : ""
        const same = twins(option).filter((other) => other.status === option.status)
        if (!same.length) return status
        const tail = option.id.slice(-6)
        const code = same.some((other) => other.id.slice(-6) === tail) ? option.id : tail
        return [status, code].filter(Boolean).join(" · ")
    })
}

/** Menção em trânsito: arraste e cópia entre o texto, as relações e os detalhes. */
export const MENTION_DRAG_TYPE = "application/x-campaign-mention"
export const TOKEN_DRAG_TYPE = "application/x-campaign-token"

export interface CarriedMention {
    href: string
    label: string
    /** Entrada da campanha; ausente nas menções do catálogo e nas notas. */
    entry?: { id: string; kind: JournalEntryKind; title: string }
}

export const carriedEntry = (entry: { id: string; kind: JournalEntryKind; title: string }, label = entry.title): CarriedMention => ({ href: entryLink(entry.kind, entry.id), label, entry: { id: entry.id, kind: entry.kind, title: entry.title } })

/** Texto do link sem os caracteres que quebrariam o Markdown. */
export const mentionMarkdown = ({ href, label }: Pick<CarriedMention, "href" | "label">) => `[${label.replace(/([\\[\]*_`~<])/g, "\\$1").replace(/\s+/g, " ").trim()}](${href})`

export function readCarried(data: Pick<DataTransfer, "getData"> | null): CarriedMention | null {
    try {
        const value = JSON.parse(data?.getData(MENTION_DRAG_TYPE) || "null") as CarriedMention | null
        return value && typeof value.href === "string" && typeof value.label === "string" ? value : null
    } catch {
        return null
    }
}

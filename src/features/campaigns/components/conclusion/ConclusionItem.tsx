"use client"

import Link from "next/link"
import { EyeOff, Pencil, Send, Sparkles, SquareArrowOutUpRight, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { CONCLUSION_ENTRY_KIND } from "../../conclusion/constants"
import type { ConclusionDto, ConclusionItemDto } from "../../conclusion/types"
import { journalHref } from "../../journal/links"

const NAMES = new Intl.ListFormat("pt-BR", { type: "conjunction" })
const PILL = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"

/** Quem lê hoje, pela entrada do Diário: o mestre pode ter mudado por lá. */
export function readersText(visibility: NonNullable<ConclusionItemDto["entry"]>["visibility"], players: ConclusionDto["players"]) {
    if (visibility.mode === "party") return "Publicado para o grupo"
    const names = players.filter((player) => visibility.memberIds.includes(player.id)).map((player) => player.name)
    return visibility.mode === "members" && names.length ? `Publicado para ${NAMES.format(names)}` : "No Diário, só para você"
}

interface Props {
    campaignId: string
    item: ConclusionItemDto
    players: ConclusionDto["players"]
    editable: boolean
    busy: boolean
    onEdit: () => void
    onPublish: () => void
    onDiscard: () => void
    onRestore: () => void
}

export function ConclusionItem({ campaignId, item, players, editable, busy, onEdit, onPublish, onDiscard, onRestore }: Props) {
    const { status, entry } = item
    const open = status === "draft" || status === "withdrawn"
    return (
        <article aria-label={item.title} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <header className="flex flex-wrap items-center gap-2">
                <h4 className="mr-auto min-w-0 break-words text-sm font-semibold text-white">{item.title}</h4>
                {item.subject && <span className={`${PILL} border-white/15 text-white/80`}>{item.subject.name}</span>}
                {item.origin === "ai" && (
                    <span className={`${PILL} border-white/15 text-white/70`}>
                        <Sparkles className="size-3" aria-hidden /> {item.edited ? "Sugestão que você ajustou" : "Sugestão da IA"}
                    </span>
                )}
                {entry ? (
                    <span className={`${PILL} border-emerald-400/40 text-emerald-200`}>{readersText(entry.visibility, players)}</span>
                ) : (
                    <span className={`${PILL} border-white/15 text-white/70`}>
                        <EyeOff className="size-3" aria-hidden /> Só você vê
                    </span>
                )}
            </header>
            {status === "withdrawn" && <p className="text-sm text-amber-200">A entrada foi excluída no Diário, e ninguém mais lê este texto. Ele voltou a ser um rascunho seu.</p>}
            <div className="text-sm text-white/85">
                <JournalText>{item.body}</JournalText>
            </div>
            {item.origin === "ai" && item.section === "epilogue" && <p className="text-xs text-white/55">O que acontece depois do fim foi imaginado pela IA. Só o ponto de partida vem do que o grupo jogou.</p>}
            {item.sources.length > 0 && (
                <details className="text-sm text-white/70">
                    <summary className="w-fit cursor-pointer rounded text-white/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">De onde veio ({item.sources.length})</summary>
                    <ul className="mt-2 space-y-2 border-l border-white/10 pl-3">
                        {item.sources.map((source, i) => (
                            <li key={`${source.id}:${i}`}>
                                <p className="font-medium text-white/80">
                                    {source.label}
                                    {(!source.readers || source.readers.mode === "master") && <span className="font-normal text-amber-200/90"> · só você tem</span>}
                                </p>
                                <blockquote className="break-words">“{source.quote}”</blockquote>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {entry && (
                <Button asChild size="sm" variant="outline">
                    <Link href={journalHref(campaignId, { entryId: entry.id, kind: CONCLUSION_ENTRY_KIND[item.section] })}>
                        <SquareArrowOutUpRight aria-hidden /> Corrigir ou mudar quem vê no Diário
                    </Link>
                </Button>
            )}
            {editable && open && (
                <footer className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} aria-label={`Publicar ${item.title}`} onClick={onPublish}>
                        <Send aria-hidden /> Publicar
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} aria-label={`Corrigir ${item.title}`} onClick={onEdit}>
                        <Pencil aria-hidden /> Corrigir
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} aria-label={`Descartar ${item.title}`} onClick={onDiscard}>
                        <Trash2 aria-hidden /> Descartar
                    </Button>
                </footer>
            )}
            {editable && status === "discarded" && (
                <Button size="sm" variant="outline" disabled={busy} aria-label={`Recuperar ${item.title}`} onClick={onRestore}>
                    <Undo2 aria-hidden /> Recuperar
                </Button>
            )}
        </article>
    )
}

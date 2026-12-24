"use client"

import { Lightbulb } from "lucide-react"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { KNOWLEDGE_SHOWN_LABELS, type JournalKnowledgeDto, type KnowledgeSessionDto } from "../../../journal/knowledge"
import { playDate } from "../../../play/when"
import { JournalMentionBadge } from "../entity/JournalMentionBadge"
import { JournalBody } from "../JournalBody"

export const exact = (at: number | string) => new Date(at).toLocaleDateString("pt-BR")
export const sessionDay = ({ startedAt, when }: KnowledgeSessionDto) => playDate(startedAt, when, exact)

/** Como e quando se soube. */
function Discovery({ discovery: { how, session, who, names } }: Pick<JournalKnowledgeDto, "discovery">) {
    const by = names.length ? `Descoberto por ${names.join(", ")}` : who === "you" ? "Você descobriu" : who === "group" ? "O grupo sabe" : null
    const day = session && `sessão ${session.when?.precision === "approximate" ? "" : "de "}${sessionDay(session)}`
    const parts = [by, how, day].filter(Boolean)
    return parts.length ? <p className="break-words text-xs text-white/60">{parts.join(" · ")}</p> : null
}

/** Uma informação como o leitor a recebe. Nada aqui diz se ela é falsa: quem lê só sabe o que lhe contaram. */
export function KnowledgeItem({ campaignId, item }: { campaignId: string; item: JournalKnowledgeDto }) {
    const { identity, shown, believer } = item
    return (
        <div className="min-w-0 space-y-1 text-sm" data-testid={`journal-knowledge-${item.id}`}>
            {shown !== "confirmed" && (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                    <RarityChip color={shown === "rumor" ? rarityColors.legendary : rarityColors.rare}>{shown === "belief" ? "Alguém contou" : KNOWLEDGE_SHOWN_LABELS[shown]}</RarityChip>
                    {believer && <JournalMentionBadge campaignId={campaignId} id={believer.id} kind={believer.kind} label={believer.title} />}
                </p>
            )}
            {identity && (
                <p className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-white/60">Identidade:</span>
                    {identity.entry ? <JournalMentionBadge campaignId={campaignId} id={identity.entry.id} kind={identity.entry.kind} label={identity.name} /> : <span className="break-words font-semibold text-white">{identity.name}</span>}
                </p>
            )}
            {item.text ? (
                <JournalBody campaignId={campaignId} mentions={item.mentions} catalogImages={item.catalogImages}>
                    {item.text}
                </JournalBody>
            ) : (
                item.kind === "presence" && <p className="text-white/80">Descoberta registrada.</p>
            )}
            <Discovery discovery={item.discovery} />
        </div>
    )
}

export function KnowledgeList({ campaignId, items, title = "O que você sabe" }: { campaignId: string; items: readonly JournalKnowledgeDto[] | undefined; title?: string }) {
    if (!items?.length) return null
    return (
        <section aria-label={title} className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-white/70">
                <Lightbulb className="size-3.5 text-primary" aria-hidden /> {title}
            </h4>
            <ul className="space-y-3">
                {items.map((item) => (
                    <li key={item.id} className="border-b border-white/10 pb-3 last:border-0 last:pb-0">
                        <KnowledgeItem campaignId={campaignId} item={item} />
                    </li>
                ))}
            </ul>
        </section>
    )
}

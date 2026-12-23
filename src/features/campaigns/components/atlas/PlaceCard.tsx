"use client"

import { useEffect, useMemo, useRef, type ReactNode } from "react"
import { DoorOpen, MapPin, X } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import { ATLAS_LEVEL_LABELS } from "../../atlas/constants"
import type { AtlasCardDto, AtlasPlaceDto } from "../../atlas/types"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import type { JournalMentionDto } from "../../journal/types"
import { useAtlasCard } from "../../hooks/useCampaignAtlas"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { EntryDetails } from "../journal/EntryDetails"
import { InsidePreviewContext, JournalMentionsProvider } from "../journal/entity/entity-context"
import { JournalMentionBadge, MentionCardsContext, useOpenEntry } from "../journal/entity/JournalMentionBadge"
import { JournalBody } from "../journal/JournalBody"

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-1.5">
            <h4 className="text-xs font-semibold text-white/50">{title}</h4>
            {children}
        </section>
    )
}

function Mentions({ campaignId, title, items }: { campaignId: string; title: string; items: readonly JournalMentionDto[] }) {
    if (!items.length) return null
    return (
        <Section title={title}>
            <ul className="flex flex-wrap gap-1">
                {items.map((item) => (
                    <li key={item.id} className="max-w-full">
                        <JournalMentionBadge campaignId={campaignId} id={item.id} kind={item.kind} label={item.title} />
                    </li>
                ))}
            </ul>
        </Section>
    )
}

function CardSkeleton() {
    return (
        <div role="status" className="space-y-3 motion-reduce:[&_*]:animate-none">
            <span className="sr-only">Carregando o lugar…</span>
            <Skeleton className="h-28 w-full rounded-xl bg-white/[0.07]" />
            <Skeleton className="h-5 w-40 bg-white/[0.07]" />
            <Skeleton className="h-3 w-full bg-white/[0.07]" />
            <Skeleton className="h-3 w-4/5 bg-white/[0.07]" />
            <Skeleton className="h-12 w-full rounded-xl bg-white/[0.07]" />
        </div>
    )
}

function CardContent({ campaignId, card, place, places, current, onShow, onOpen }: { campaignId: string; card: AtlasCardDto; place: AtlasPlaceDto | null; places: readonly AtlasPlaceDto[]; current: string | null; onShow: (place: AtlasPlaceDto) => void; onOpen: (place: AtlasPlaceDto) => void }) {
    const { entry, imageUrl, npcs, quests, events } = card
    const openEntry = useOpenEntry(campaignId)
    const inner = place ? places.filter((other) => other.parentId === place.id) : []
    return (
        <div className="space-y-3 text-sm">
            {imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada
                <img src={imageUrl} alt={`Imagem de ${entry.title}`} className="max-h-44 w-full rounded-xl border border-white/10 object-cover" />
            )}
            {place?.hasMap && place.id !== current && (
                <Button className="w-full" onClick={() => onOpen(place)}>
                    <DoorOpen aria-hidden /> Entrar em {place.title}
                </Button>
            )}
            {entry.body.trim() ? (
                <JournalBody campaignId={campaignId} mentions={entry.mentions} images={entry.images}>
                    {entry.body}
                </JournalBody>
            ) : (
                !entry.details && <p className="text-white/60">Ainda não há nada escrito sobre este registro.</p>
            )}
            <EntryDetails campaignId={campaignId} details={entry.details} />
            {npcs.length > 0 && (
                <Section title="Quem está aqui">
                    <MentionCardsContext.Provider value={true}>
                        <ul className="space-y-1.5">
                            {npcs.map((npc) => (
                                <li key={npc.id}>
                                    {npc.role && <p className="mb-0.5 text-xs text-white/60">{npc.role}</p>}
                                    <JournalMentionBadge campaignId={campaignId} id={npc.id} kind={npc.kind} label={npc.title} className="block w-full" />
                                </li>
                            ))}
                        </ul>
                    </MentionCardsContext.Provider>
                </Section>
            )}
            <Mentions campaignId={campaignId} title="Missões" items={quests} />
            <Mentions campaignId={campaignId} title="Acontecimentos" items={events} />
            {inner.length > 0 && (
                <Section title="Lugares aqui dentro">
                    <ul className="flex flex-wrap gap-1.5">
                        {inner.map((other) => (
                            <li key={other.id}>
                                <Button size="sm" variant="outline" onClick={() => onShow(other)}>
                                    <MapPin aria-hidden /> {other.title}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}
            <Button size="sm" variant="ghost" onClick={() => openEntry(entry.id, entry.kind)}>
                Abrir no diário
            </Button>
        </div>
    )
}

/** Moldura do cartão e do painel de rotas: ao lado do mapa no computador, folha inferior no celular. Nunca bloqueia o mapa. */
export function AtlasAside({ label, title, subtitle, onClose, children }: { label: string; title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
    const root = useRef<HTMLElement>(null)
    // Ao fechar, o teclado volta para o ponto ou o lugar que abriu.
    useEffect(() => {
        // No celular, a folha inferior pode abrir abaixo da dobra.
        const box = root.current?.getBoundingClientRect()
        if (box && box.bottom - window.innerHeight > box.height / 2) root.current?.scrollIntoView({ block: "nearest" })
        const origin = document.activeElement
        return () => {
            setTimeout(() => {
                if (origin instanceof HTMLElement && origin.isConnected && (!document.activeElement || document.activeElement === document.body)) origin.focus({ preventScroll: true })
            }, 0)
        }
    }, [])
    return (
        <aside
            ref={root}
            aria-label={label}
            onKeyDown={(event) => {
                // Um diálogo aberto daqui sobe o evento pelo React, mas não está no cartão.
                if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
                event.stopPropagation()
                onClose()
            }}
            className="absolute inset-x-0 bottom-0 z-30 flex max-h-[62%] min-h-0 flex-col rounded-t-2xl border border-white/10 bg-slate-950/95 shadow-2xl backdrop-blur @3xl:inset-y-0 @3xl:left-auto @3xl:max-h-none @3xl:w-80 @3xl:rounded-xl @5xl:static @5xl:w-auto @5xl:bg-black/20 @5xl:shadow-none"
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold text-white">{title}</h3>
                    {subtitle && <p className="text-xs text-white/60">{subtitle}</p>}
                </div>
                <Button size="icon" variant="ghost" aria-label="Fechar" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3">{children}</div>
        </aside>
    )
}

/** Cartão de um registro marcado no atlas. O servidor já tirou o que o leitor não pode ver. `children`: os controles do mestre. */
export function PlaceCard({ campaignId, entryId, as, title, place, places, current, onShow, onOpen, onClose, children }: { campaignId: string; entryId: string; as: string | null; title: string; place: AtlasPlaceDto | null; places: readonly AtlasPlaceDto[]; current: string | null; onShow: (place: AtlasPlaceDto) => void; onOpen: (place: AtlasPlaceDto) => void; onClose: () => void; children?: (card: AtlasCardDto | null) => ReactNode }) {
    const query = useAtlasCard(campaignId, entryId, as)
    const lost = query.isError && lostAccess(query.error)
    const card = lost ? null : (query.data ?? null)
    const mentions = useMemo(() => {
        if (!card) return []
        const all = [...card.entry.mentions, ...card.npcs, ...card.quests, ...card.events]
        return [...new Map(all.map((mention) => [mention.id, mention])).values()]
    }, [card])
    const level = place?.level ? ATLAS_LEVEL_LABELS[place.level] : null
    return (
        <AtlasAside label="Cartão do lugar" title={card?.entry.title ?? title} subtitle={[level, card && JOURNAL_ENTRY_KIND_LABELS[card.entry.kind]].filter(Boolean).join(" · ")} onClose={onClose}>
            {card ? (
                <InsidePreviewContext.Provider value={!!as}>
                    <JournalMentionsProvider mentions={mentions} catalogImages={card.entry.catalogImages}>
                        <CardContent campaignId={campaignId} card={card} place={place} places={places} current={current} onShow={onShow} onOpen={onOpen} />
                    </JournalMentionsProvider>
                </InsidePreviewContext.Provider>
            ) : lost ? (
                <p role="alert" className="text-sm text-white/70">
                    Este registro não está mais disponível.
                </p>
            ) : query.isError ? (
                <ErrorState title="Não foi possível carregar o lugar" onRetry={() => void query.refetch()} />
            ) : (
                <CardSkeleton />
            )}
            {children?.(card)}
        </AtlasAside>
    )
}

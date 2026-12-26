"use client"

import { useState } from "react"
import { Loader2, Scale } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import type { ExpectedParty } from "../../adventures/schema"
import type { PartyEncounterDto } from "../../adventures/types"
import { RATING_LABELS } from "../../encounters/constants"
import { suggestionText, xpText } from "../../encounters/view"
import type { PlannedParty } from "../../format/view"
import { useParty, usePartyActions } from "../../hooks/useAdventures"
import { DEFAULT_PARTY, PartyFields } from "./PartyFields"

const partyText = ({ size, level }: PlannedParty) => `${size} ${size === 1 ? "personagem" : "personagens"} de nível ${level}`

/** Ajustar para este grupo (DND-146): cada encontro lido para quem vai jogar. Nada muda sem o mestre aceitar. */
export function PartyDialog({ campaignId, editable, open, close }: { campaignId: string; editable: boolean; open: (row: PartyEncounterDto) => void; close: () => void }) {
    const query = useParty(campaignId)
    const actions = usePartyActions(campaignId)
    const [draft, setDraft] = useState<ExpectedParty | null>(null)
    const [taken, setTaken] = useState(0)
    const first = query.data?.pages[0]
    const items = query.data?.pages.flatMap((page) => page.items) ?? []
    const party = draft ?? first?.expected ?? { ...DEFAULT_PARTY, ...first?.planned }
    const saved = JSON.stringify(first?.expected ?? null) === JSON.stringify(party)
    const planned = first?.planned
    const differs = planned && (planned.size !== party.size || planned.level !== party.level)
    return (
        <GlassModal open onOpenChange={(next) => !next && close()}>
            <GlassModalContent size="full">
                <div className="space-y-5">
                    <GlassModalHeader>
                        <GlassModalTitle className="flex items-center gap-2">
                            <Scale className="size-5 shrink-0 text-primary" aria-hidden /> Ajustar para este grupo
                        </GlassModalTitle>
                        <GlassModalDescription>As sugestões só tiram ou devolvem criaturas do encontro. Nada muda sem você aceitar.</GlassModalDescription>
                    </GlassModalHeader>
                    {!first ? (
                        query.isError ? (
                            <ErrorState title="Não foi possível ler os encontros" onRetry={() => void query.refetch()} />
                        ) : (
                            <div role="status" aria-label="Lendo os encontros" className="space-y-3">
                                <Skeleton className="h-28 w-full rounded-xl" />
                                <Skeleton className="h-20 w-full rounded-xl" />
                                <Skeleton className="h-20 w-full rounded-xl" />
                            </div>
                        )
                    ) : (
                        <>
                            {first.heroes.length > 0 ? (
                                <p className="text-sm text-white/80">
                                    Contando as fichas dos jogadores: {first.heroes.map(({ name, level }) => `${name}${level ? ` (nível ${level})` : ""}`).join(", ")}.
                                </p>
                            ) : (
                                <section aria-label="Grupo previsto" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                    <p className="text-sm text-white/70">Ainda não há fichas de jogadores. Diga como o grupo deve ser.</p>
                                    <PartyFields key={JSON.stringify([first.expected, planned, taken])} value={party} disabled={!editable || actions.busy} onChange={setDraft} />
                                    {planned && (
                                        <p className="flex min-h-7 flex-wrap items-center gap-x-1 text-xs text-white/60">
                                            Previsto na campanha: {partyText(planned)}.
                                            {differs && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-7 px-2 text-xs"
                                                    disabled={!editable || actions.busy}
                                                    onClick={() => {
                                                        setDraft({ ...party, ...planned })
                                                        // Os campos guardam o que está sendo digitado: recomeçam com o valor novo.
                                                        setTaken(taken + 1)
                                                    }}
                                                >
                                                    Usar o previsto
                                                </Button>
                                            )}
                                        </p>
                                    )}
                                    <Button size="sm" disabled={!editable || actions.busy || saved} onClick={() => void actions.save(party).then((done) => done && setDraft(null))}>
                                        {actions.busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Usar este grupo
                                    </Button>
                                </section>
                            )}
                            {items.length ? (
                                <ul aria-label="Encontros" aria-busy={query.isFetching} className="space-y-2">
                                    {items.map((row) => (
                                        <li key={row.blockId} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
                                            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                                                <p className="break-words font-medium text-white">
                                                    {row.title} <span className="font-normal text-white/50">{row.session}</span>
                                                </p>
                                                <p className="text-white/70">{row.gap ?? `${row.enemies} ${row.enemies === 1 ? "inimigo" : "inimigos"} · ${xpText(row.xp)}${row.rating ? ` · ${RATING_LABELS[row.rating]}` : ""}`}</p>
                                                {row.suggestion && (
                                                    <p className="break-words text-amber-100">
                                                        {suggestionText(row.suggestion)}. Fica com {xpText(row.suggestion.xp)}: {RATING_LABELS[row.suggestion.rating]}.
                                                    </p>
                                                )}
                                            </div>
                                            <Button size="sm" variant="ghost" aria-label={`Abrir ${row.title}`} onClick={() => open(row)}>
                                                Abrir
                                            </Button>
                                            {row.suggestion && (
                                                <Button size="sm" variant="outline" aria-label={`Aplicar a sugestão em ${row.title}`} disabled={!editable || actions.busy} onClick={() => void actions.apply(row)}>
                                                    Aplicar
                                                </Button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-white/60">Nenhum encontro preparado no plano.</p>
                            )}
                            {query.hasNextPage && (
                                <Button size="sm" variant="ghost" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                                    {query.isFetchingNextPage && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Mostrar mais encontros
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

"use client"

import Link from "next/link"
import { ScrollText } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassCard } from "@/components/ui/glass-card"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { analysisLabels, recapSections } from "../../analysis/constants"
import { useViewAs } from "../../hooks/useViewAs"
import { useAnalyzedSessions } from "../../hooks/useSessionAnalysis"
import { playDate, playOf, type PlayWhen } from "../../play/when"
import { campaignRoutes } from "../../routes"
import { RegisterPlayButton } from "../closing/RegisterPlayButton"

const exact = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const day = ({ startedAt, when }: { startedAt: number; when?: PlayWhen }) => playDate(startedAt, when, exact)

/** Aba Sessões (DND-103): análises publicadas, feitos por jogador e o que ficou em aberto. O mestre vê o que falta revisar. */
export function JournalSessions({ campaignId, editable }: { campaignId: string; /** A campanha está em jogo. */ editable: boolean }) {
    const viewing = useViewAs() !== null
    const { data, isError, refetch } = useAnalyzedSessions(campaignId)
    if (isError) return <ErrorState title="Não foi possível carregar as sessões" onRetry={() => void refetch()} />
    if (!data) return <Skeleton className="h-64 w-full rounded-xl" aria-label="Carregando sessões" />
    const href = (rid: string) => campaignRoutes.analysis(campaignId, rid)
    const dates = new Map(data.sessions.map((s) => [s.recordingId, day(s)]))
    // A página da análise é a do mestre: pela visão de um jogador, os links ficam desligados.
    const when = (rid: string) => viewing ? dates.get(rid) : (
        <Link className="text-primary hover:underline" href={href(rid)}>
            {dates.get(rid)}
        </Link>
    )
    return (
        <div className="space-y-6" data-testid="journal-sessions">
            {data.owner && editable && (
                <div className="flex justify-end">
                    <RegisterPlayButton campaignId={campaignId} />
                </div>
            )}
            {!!data.drafts?.length && (
                <GlassCard className="space-y-2 p-4">
                    <h3 className="font-semibold">Para revisar ou publicar</h3>
                    <ul className="space-y-1 text-sm" aria-label="Análises para revisar">
                        {data.drafts.map((d) => (
                            <li key={d.recordingId}>
                                <Link className="text-primary hover:underline" href={href(d.recordingId)}>
                                    {playOf(d.title || "Sessão", d.startedAt, d.when, exact)}
                                </Link>{" "}
                                · {d.status === "review" && !d.pending ? "Revisada, ainda não publicada" : analysisLabels[d.status]}
                                {d.pending > 0 && ` · ${d.pending} ${d.pending === 1 ? "pendente" : "pendentes"}`}
                            </li>
                        ))}
                    </ul>
                </GlassCard>
            )}
            {data.sessions.length ? (
                <ul className="space-y-3" aria-label="Sessões publicadas">
                    {data.sessions.map((s) => (
                        <li key={s.recordingId}>
                            <GlassCard className="space-y-1 p-4">
                                <h3 className="font-semibold">
                                    {viewing ? (
                                        s.title || playOf("Sessão", s.startedAt, s.when, exact)
                                    ) : (
                                        <Link className="hover:underline" href={href(s.recordingId)}>
                                            {s.title || playOf("Sessão", s.startedAt, s.when, exact)}
                                        </Link>
                                    )}
                                </h3>
                                <p className="text-xs text-muted-foreground">{day(s)}</p>
                                {s.summary && <p className="line-clamp-4 whitespace-pre-wrap text-sm">{s.summary}</p>}
                            </GlassCard>
                        </li>
                    ))}
                </ul>
            ) : (
                <EmptyState icon={ScrollText} title="Nenhuma sessão publicada" description={data.owner ? "Revise e publique uma sessão para ela aparecer aqui. Sem gravação, registre o que aconteceu." : "As análises aparecem aqui quando o mestre publicar."} />
            )}
            {data.feats.length > 0 && (
                <section className="space-y-3" aria-label="Feitos por jogador">
                    <h3 className="font-semibold">Feitos por jogador</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {data.feats.map(({ member, feats }) => (
                            <GlassCard key={member.id} className="space-y-1 p-4">
                                <h4 className="text-sm font-semibold">
                                    {member.name} ({feats.length})
                                </h4>
                                <ul className="space-y-0.5 text-sm">
                                    {feats.map((feat, i) => (
                                        <li key={i}>
                                            {feat.title}
                                            {!feat.objective && <span className="text-xs text-muted-foreground"> (sugerido pela IA)</span>} · {when(feat.recordingId)}
                                        </li>
                                    ))}
                                </ul>
                            </GlassCard>
                        ))}
                    </div>
                </section>
            )}
            {data.hooks.length > 0 && (
                <section className="space-y-2" aria-label="Pontas soltas">
                    <h3 className="font-semibold">Pontas soltas</h3>
                    <ul className="space-y-1 text-sm">
                        {data.hooks.map((hook, i) => (
                            <li key={i}>
                                <span className="text-xs text-muted-foreground">{recapSections[hook.section]}:</span> {hook.text} · {when(hook.recordingId)}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    )
}

"use client"

import { useState } from "react"
import { ArrowRight, CircleCheck, FlaskConical, Lightbulb, Quote } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { IMPACT_GROUP_LABELS, IMPACT_GROUPS } from "../../../coherence/constants"
import type { SimulationDto } from "../../../coherence/dto"
import type { Impact } from "../../../coherence/types"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { useCoherenceActions, useSimulation, type CoherenceActions } from "../../../hooks/useCoherence"
import type { Campaign } from "../../../types"
import { GuardedModal } from "../../closing/ClosingDialog"
import type { PreparationNavigation } from "../preparation-navigation"
import { SimulationSkeleton } from "./CoherenceSkeleton"
import { PILL, PlaceButton, ReadingBar } from "./coherence-ui"
import { adjustable, ForwardDialog } from "./ForwardDialog"
import { draftFor, draftOf, HypothesisForm, type HypothesisDraft } from "./HypothesisForm"

/** A hipótese é sempre tracejada e com selo, para não se confundir com o que aconteceu. */
const DASHED = "border border-dashed border-amber-300/40"
const Hypothetical = () => <span className={cn(PILL, "border-dashed border-amber-300/60 text-amber-100")}>Hipótese</span>

/**
 * "E se…" (DND-143): fica por cima da tela em que o mestre estava, que continua montada. Sair apaga a hipótese. Abrir um trecho só
 * fecha o painel: voltar no navegador ou abrir "E se…" de novo a mostra.
 */
export function SimulationPanel({ campaign, navigation, subject }: { campaign: Campaign; navigation: PreparationNavigation; /** "sim" ou o registro ou item de que ela parte. */ subject: string }) {
    const query = useSimulation(campaign.id)
    const actions = useCoherenceActions(campaign.id)
    const [edited, setEdited] = useState<HypothesisDraft | null>(null)
    const [asked, setEditing] = useState<boolean | null>(null)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    const current = data?.current ?? null
    const editable = Boolean(data?.canEdit) && campaign.status === "active"
    // Aberta a partir de um registro ou de uma cena, começa pelo formulário sobre ele, a não ser que a hipótese aberta já seja essa.
    const about = subject === "sim" || (current !== null && (Object.values(current.hypothesis) as unknown[]).includes(subject))
    const form = editable && ((asked ?? !about) || !current)
    /** A hipótese que esta janela mostrou: sair só apaga essa, nunca a que outra janela abriu depois. */
    const [shown, setShown] = useState<number | null>(null)
    if (data && current && !form && shown !== data.revision) setShown(data.revision)
    const [stuck, setStuck] = useState(false)
    const [forwarding, forward] = useState<Impact | null>(null)
    const [sent, setSent] = useState<ReadonlySet<string>>(new Set())
    const latest = forwarding && current?.result?.impacts.find((impact) => impact.id === forwarding.id && !impact.byHand)
    const exit = () => navigation.go({ simulate: null }, { replace: true })
    const leave = async () => {
        if (!current || !editable || shown === null) return exit()
        if (await actions.run({ method: "delete", path: "simulation", revision: shown })) return exit()
        setStuck(true)
    }
    const draft = data && (edited ?? (about && current ? draftOf(current.hypothesis, current.context) : draftFor(subject, data.options)))
    return (
        <GuardedModal title="E se…" description="Suponha uma mudança e veja o que ela atinge na preparação." size="full" dirty={form && edited !== null} busy={actions.pending} onClose={() => void leave()}>
            {(close) => (
                <>
                    <p role="note" className={cn("sticky top-0 z-10 flex items-center gap-2 rounded-lg bg-black/80 px-3 py-2 text-sm font-semibold text-amber-100 backdrop-blur", DASHED)}>
                        <FlaskConical className="size-4 shrink-0" aria-hidden /> Simulação: nada disto aconteceu
                    </p>
                    {stuck && (
                        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                            <span className="min-w-0 flex-1 basis-56">A hipótese não foi apagada. Se outra janela abriu uma nova, é ela que aparece aqui: sair de novo apaga a que está na tela.</span>
                            <Button size="sm" variant="outline" onClick={exit}>
                                Fechar sem apagar
                            </Button>
                        </div>
                    )}
                    {!data || !draft ? (
                        query.isError ? (
                            <ErrorState card size="sm" title="Não foi possível abrir a simulação." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                        ) : (
                            <SimulationSkeleton />
                        )
                    ) : form ? (
                        <HypothesisForm
                            draft={draft}
                            options={data.options}
                            pending={actions.pending}
                            onChange={setEdited}
                            onSubmit={(hypothesis) =>
                                void actions.run({ method: "put", path: "simulation", revision: data.revision, body: { hypothesis, context: draft.context.trim() } }).then((saved) => {
                                    if (!saved) return
                                    setEdited(null)
                                    setEditing(false)
                                })
                            }
                            onCancel={() => {
                                if (!current) return close()
                                setEdited(null)
                                setEditing(false)
                            }}
                        />
                    ) : current ? (
                        <Outcome
                            data={data}
                            current={current}
                            actions={actions}
                            editable={editable}
                            navigation={navigation}
                            onEdit={() => {
                                setEdited(draftOf(current.hypothesis, current.context))
                                setEditing(true)
                            }}
                            onLeave={close}
                            sent={sent}
                            onForward={forward}
                        />
                    ) : (
                        <p className="text-sm text-white/70">Campanha arquivada: não dá para abrir uma simulação.</p>
                    )}
                    {data && forwarding && (
                        <ForwardDialog
                            latest={latest ? { type: "impact", id: latest.id, stamp: latest.stamp, revision: data.revision } : null}
                            title={latest?.title ?? forwarding.title}
                            ids={(latest ?? forwarding).targets}
                            targets={data.targets}
                            suggestion={forwarding.suggestion}
                            actions={actions}
                            onForwarded={() => setSent(new Set(sent).add(`${data.revision}:${forwarding.id}`))}
                            onClose={() => forward(null)}
                        />
                    )}
                </>
            )}
        </GuardedModal>
    )
}

function Outcome({ data, current, actions, editable, navigation, onEdit, onLeave, sent, onForward }: { data: SimulationDto; current: NonNullable<SimulationDto["current"]>; actions: CoherenceActions; editable: boolean; navigation: PreparationNavigation; onEdit: () => void; onLeave: () => void; sent: ReadonlySet<string>; onForward: (impact: Impact) => void }) {
    const { result, problem, ideas } = current
    return (
        <div className="space-y-4 text-sm text-white">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="mr-auto min-w-0 break-words text-base font-semibold">
                    {result?.title ?? "Esta hipótese não vale mais"} <Hypothetical />
                </h3>
                {editable && (
                    <Button size="sm" variant="outline" disabled={actions.pending} onClick={onEdit}>
                        Mudar hipótese
                    </Button>
                )}
                <Button size="sm" variant="ghost" onClick={onLeave}>
                    Sair da simulação
                </Button>
            </div>
            {problem && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-amber-100">
                    {problem}
                </p>
            )}
            {current.context && <p className="break-words text-white/70">Contexto: {current.context}</p>}
            {result && (
                <>
                    {!result.impacts.length && <p className="text-white/70">Nada do que está preparado depende disto.</p>}
                    {IMPACT_GROUPS.map((group) => {
                        const rows = result.impacts.filter((impact) => impact.group === group)
                        if (!rows.length) return null
                        return (
                            <section key={group} aria-label={IMPACT_GROUP_LABELS[group]} className="space-y-2">
                                <h4 className="font-semibold">
                                    {IMPACT_GROUP_LABELS[group]} <span className="tabular-nums text-white/50">{rows.length}</span>
                                </h4>
                                <ul className="space-y-2">
                                    {rows.map((impact) => (
                                        <li key={impact.id}>
                                            <ImpactCard impact={impact} data={data} pending={actions.pending} editable={editable} navigation={navigation} forwarded={sent.has(`${data.revision}:${impact.id}`)} onForward={() => onForward(impact)} />
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )
                    })}
                    {result.left > 0 && <p className="text-white/60">Há mais {result.left} impactos além destes.</p>}
                    {result.solved.length > 0 && (
                        <section aria-label="Deixaria de ser problema" className="space-y-1">
                            <h4 className="font-semibold">Deixaria de ser problema</h4>
                            <ul className="space-y-0.5 text-white/80">
                                {result.solved.map((title, i) => (
                                    <li key={i} className="flex items-start gap-2">
                                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-300" aria-hidden /> <span className="min-w-0 break-words">{title}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                    <ReadingBar run={data.run} simulation editable={editable} actions={actions} label={ideas ? "Analisar de novo" : "Analisar com IA"} disabled={ideas !== null && !current.aged} hint="A IA pode sugerir reações e outros caminhos a partir destes impactos. É um pedido pago." />
                    {ideas && <Ideas ideas={ideas} aged={current.aged} />}
                </>
            )}
        </div>
    )
}

function Ideas({ ideas, aged }: { ideas: NonNullable<NonNullable<SimulationDto["current"]>["ideas"]>; aged: boolean }) {
    return (
        <section aria-label="Ideias da IA" className="space-y-2">
            <h4 className="font-semibold">Ideias da IA</h4>
            {aged && <p className="text-amber-100">Os impactos mudaram depois desta análise.</p>}
            {!ideas.length && <p className="text-white/70">A IA não viu nada além do que está acima.</p>}
            <ul className="space-y-2">
                {ideas.map((idea, i) => (
                    <li key={i} className={cn("space-y-1 rounded-lg bg-white/[0.03] p-3", DASHED)}>
                        <p className="flex flex-wrap items-center gap-1.5">
                            <span className="break-words font-semibold">{idea.title}</span>
                            <span className={cn(PILL, "border-white/15 text-white/80")}>Possível</span>
                            <span className="text-xs text-white/60">{idea.group === "path" ? "Outro caminho" : "Consequência"}</span>
                        </p>
                        <p className="break-words text-white/80">{idea.text}</p>
                        <p className="flex items-start gap-1.5 text-xs text-white/60">
                            <Quote className="mt-0.5 size-3 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{idea.quote}</span>
                        </p>
                    </li>
                ))}
            </ul>
        </section>
    )
}

function ImpactCard({ impact, data, pending, editable, navigation, forwarded, onForward }: { impact: Impact; data: SimulationDto; pending: boolean; editable: boolean; navigation: PreparationNavigation; forwarded: boolean; onForward: () => void }) {
    const fixable = impact.byHand ? [] : adjustable(impact.targets, data.targets)
    return (
        <article aria-label={impact.title} data-testid="simulation-impact" className={cn("space-y-2 rounded-lg bg-white/[0.03] p-3", DASHED)}>
            <h5 className="break-words font-semibold">{impact.title}</h5>
            <p className="break-words text-white/80">{impact.text}</p>
            {impact.chain.length > 1 && (
                <ol aria-label="Como chega até aqui" className="flex flex-wrap items-center gap-1 text-xs text-white/60">
                    {impact.chain.map((step, i) => (
                        <li key={i} className="flex min-w-0 items-center gap-1">
                            {i > 0 && <ArrowRight className="size-3 shrink-0" aria-hidden />} <span className="min-w-0 break-words">{step}</span>
                        </li>
                    ))}
                </ol>
            )}
            {impact.suggestion && (
                <p className="flex items-start gap-2 text-white/80">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">{impact.suggestion}</span>
                </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
                {impact.place && <PlaceButton place={impact.place} places={data.places} label="Abrir trecho" name={`Abrir trecho: ${impact.title}`} />}
                {forwarded ? (
                    <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "linha-do-tempo", prep: null, adjust: fixable[0] ?? "sim" })}>
                        Ver nos ajustes <ArrowRight aria-hidden />
                    </Button>
                ) : (
                    editable &&
                    fixable.length > 0 && (
                        <Button size="sm" variant="outline" disabled={pending} onClick={onForward}>
                            Encaminhar para ajustes
                        </Button>
                    )
                )}
            </div>
        </article>
    )
}

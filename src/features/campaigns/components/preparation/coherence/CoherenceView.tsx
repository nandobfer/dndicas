"use client"

import { useState } from "react"
import { CircleCheck, FlaskConical, Loader2, ScanSearch, TriangleAlert } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { COHERENCE_KIND_LABELS, COHERENCE_KINDS, COHERENCE_LIMITS as L, NATURE_LABELS, NATURES } from "../../../coherence/constants"
import type { CoherenceDto, FindingDto } from "../../../coherence/dto"
import { countFindings, groupFindings, matches, type FindingFilter } from "../../../coherence/group"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { useCoherence, useCoherenceActions } from "../../../hooks/useCoherence"
import type { Campaign } from "../../../types"
import { OptionalSelect } from "../arcs/arcs-fields"
import { PreparationState } from "../PreparationState"
import type { PreparationNavigation } from "../preparation-navigation"
import { Fold } from "../timeline/reconcile/Fold"
import { CoherenceSkeleton } from "./CoherenceSkeleton"
import { countText, ReadingBar, when } from "./coherence-ui"
import { FindingCard } from "./FindingCard"
import { ForwardDialog } from "./ForwardDialog"

/** O que não fecha na preparação que ainda não foi jogada (DND-143). Só o mestre vê. */
export function CoherenceView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useCoherence(campaign.id, active)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    if (!data)
        return query.isError ? (
            <div className="pt-4">
                <ErrorState card size="sm" title="Não foi possível conferir a preparação." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            </div>
        ) : (
            <CoherenceSkeleton />
        )
    return (
        <div className="space-y-4 pt-4">
            {query.isError && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <span className="mr-auto">Não foi possível atualizar. O que está na tela pode estar desatualizado.</span>
                    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {campaign.status !== "active" && (
                <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/70">
                    Campanha arquivada: a verificação está disponível só para consulta.
                </p>
            )}
            <Findings data={data} editable={data.canEdit && campaign.status === "active"} navigation={navigation} />
        </div>
    )
}

const NO_FILTER: FindingFilter = { kind: null, nature: null }

function Findings({ data, editable, navigation }: { data: CoherenceDto; editable: boolean; navigation: PreparationNavigation }) {
    const actions = useCoherenceActions(data.campaignId)
    const [filter, setFilter] = useState(NO_FILTER)
    /** Como estava ao abrir. Fica aqui, e não no cartão: o que o mestre escreveu não se perde se o ponto sair da lista. */
    const [forwarding, forward] = useState<FindingDto | null>(null)
    const latest = forwarding && data.findings.find((row) => row.key === forwarding.key && !row.byHand)
    const { checked, solved, run } = data
    const open = data.findings.filter((row) => !row.ignored)
    const ignored = data.findings.filter((row) => row.ignored)
    const groups = groupFindings(open.filter((row) => matches(filter, row)))
    const batch = Math.min(run.unread, L.readings)
    const kinds = COHERENCE_KINDS.filter((kind) => kind === filter.kind || open.some((row) => row.kind === kind))
    const natures = NATURES.filter((nature) => nature === filter.nature || open.some((row) => row.nature === nature))
    const list = (rows: CoherenceDto["findings"]) => (
        <ul className="space-y-3">
            {rows.map((finding) => (
                <li key={finding.key}>
                    <FindingCard finding={finding} data={data} actions={actions} editable={editable} onForward={forward} />
                </li>
            ))}
        </ul>
    )
    return (
        <>
            <section aria-label="Resumo" className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4">
                <ScanSearch className="size-6 shrink-0 text-primary" aria-hidden />
                <div className="mr-auto min-w-0 flex-1 basis-56">
                    <p className="break-words text-lg font-semibold text-white" data-testid="coherence-count">
                        {countText(countFindings(open))}
                    </p>
                    <p className="text-xs text-white/60">{checked ? `Última verificação: ${when(checked.at)}. A lista acompanha o que você muda.` : "A lista acompanha o que você muda. Verificar marca um ponto para ver o que surgiu e o que se resolveu."}</p>
                </div>
                {editable && (
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => navigation.go({ simulate: "sim" })}>
                            <FlaskConical aria-hidden /> E se…
                        </Button>
                        <Button disabled={actions.pending} onClick={() => void actions.run({ method: "post", path: "check", body: {} })}>
                            {actions.pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} {checked ? "Verificar novamente" : "Verificar"}
                        </Button>
                    </div>
                )}
            </section>
            {solved.length > 0 && (
                <section aria-label="Resolvido desde a verificação anterior" className="space-y-1 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-50">
                    <p className="flex items-center gap-2 font-semibold">
                        <CircleCheck className="size-4 shrink-0" aria-hidden /> Resolvido desde a verificação anterior
                    </p>
                    <ul className="space-y-1 pl-6">
                        {solved.map(({ key, title, confirmed }) => (
                            <li key={key} className="flex flex-wrap items-center gap-x-2">
                                <span className="min-w-0 break-words">{title}</span>
                                {confirmed ? (
                                    <span className="text-xs text-emerald-50/70">Conferido</span>
                                ) : (
                                    editable && (
                                        <Button size="sm" variant="ghost" disabled={actions.pending} aria-label={`Verificar de novo: ${title}`} onClick={() => void actions.run({ method: "post", path: "check", body: { key } })}>
                                            Verificar de novo
                                        </Button>
                                    )
                                )}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {(run.unread > 0 || run.state === "running" || run.failure) && (
                <ReadingBar
                    run={run}
                    simulation={false}
                    editable={editable}
                    actions={actions}
                    disabled={!batch}
                    label={`Ler com IA (${batch})`}
                    hint={batch ? `A IA pode ler ${batch === 1 ? "1 cena, NPC ou missão" : `${batch} cenas, NPCs e missões`} em busca do que as regras não veem. Cada um é um pedido pago.${run.unread > batch ? ` Outros ${run.unread - batch} ficam para a próxima leitura.` : ""}` : "A IA já leu tudo o que está preparado."}
                />
            )}
            {open.length > 0 && (
                <div role="group" aria-label="Filtros" className="grid gap-3 sm:grid-cols-2">
                    <OptionalSelect label="Tipo" value={filter.kind} none="Todos os tipos" options={kinds.map((id) => ({ id, title: COHERENCE_KIND_LABELS[id] }))} onChange={(id) => setFilter({ ...filter, kind: kinds.find((kind) => kind === id) ?? null })} />
                    <OptionalSelect label="Natureza" value={filter.nature} none="Todas" options={natures.map((id) => ({ id, title: NATURE_LABELS[id] }))} onChange={(id) => setFilter({ ...filter, nature: natures.find((nature) => nature === id) ?? null })} />
                </div>
            )}
            <PreparationState
                status={groups.length ? "ready" : open.length ? "no-results" : "empty"}
                loading={null}
                empty={{ icon: CircleCheck, title: "Nada fora do lugar.", description: "As regras não acharam problemas no que você preparou e ainda não jogou." }}
                noResults={{ icon: ScanSearch, title: "Nada com esses filtros.", action: { label: "Limpar filtros", onClick: () => setFilter(NO_FILTER) } }}
            >
                <div className="space-y-5">
                    {groups.map((group) => (
                        <section key={group.root} aria-label={group.title} className="space-y-2">
                            {group.findings.length > 1 && (
                                <h4 className="break-words text-sm font-semibold text-white">
                                    {group.title} <span className="font-normal text-white/60">· {group.findings.length} pontos com a mesma causa</span>
                                </h4>
                            )}
                            {list(group.findings)}
                        </section>
                    ))}
                </div>
            </PreparationState>
            {ignored.length > 0 && (
                <Fold title="Ignorados" count={ignored.length}>
                    {list(ignored)}
                </Fold>
            )}
            {forwarding && <ForwardDialog latest={latest ? { type: "finding", key: latest.key, stamp: latest.stamp } : null} title={latest?.title ?? forwarding.title} ids={(latest ?? forwarding).targets} targets={data.targets} suggestion={forwarding.adjust ?? forwarding.suggestion} actions={actions} onClose={() => forward(null)} />}
        </>
    )
}

"use client"

import { useState } from "react"
import Link from "next/link"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { ACTIVE_ANALYSIS, type AnalysisStatus, type ItemStatus } from "../../analysis/constants"
import { isPublishable, REVIEW_GROUPS, reviewGroupOf, reviewGroups, type ReviewGroup } from "../../analysis/review-groups"
import type { AnalysisItem, SessionAnalysis } from "../../analysis/types"
import { useAnalysisReview, type OnChanged, type useAnalysisCommand } from "../../hooks/useSessionAnalysis"
import type { Campaign } from "../../types"
import { preparationHref } from "../../world/links"
import { CheckboxField } from "../CheckboxField"
import { DivergenceSummary } from "../preparation/timeline/compare/DivergenceSummary"
import { AnalysisHistory, versionContents } from "./AnalysisHistory"
import { BatchApplyDialog } from "./BatchApplyDialog"
import { FactButton } from "./OutsideStory"
import { ReviewItem, type Review } from "./ReviewItem"
import { StateApply } from "./StateReview"
import { VisibilityDialog } from "./VisibilityDialog"

const itemLabels: Record<AnalysisItem["group"], string> = { wiki: "Diário", recap: "Resumo", analysis: "Análise", feat: "Feitos", highlight: "Destaques", plan: "Roteiro", state: "Situação atual", outside: "Fora da história" }
type StatusFilter = ItemStatus | "all"
const statusFilters: { value: StatusFilter; label: string }[] = [{ value: "pending", label: "Pendentes" }, { value: "approved", label: "Aprovados" }, { value: "rejected", label: "Rejeitados" }, { value: "all", label: "Todos" }]
export const pendingCount = (items: AnalysisItem[]) => items.filter((item) => item.review?.status === "pending" && item.group !== "outside").length
const isPicked = (item: AnalysisItem) => item.group !== "state" && item.group !== "outside"

/** Revisão da partida (DND-132): história, roteiro, mundo e situação no mesmo lugar, por item ou em conjunto. */
export function AnalysisReview({ c, analysis: a, editable, command, onFact }: { c: Campaign; analysis: SessionAnalysis; editable: boolean; command: ReturnType<typeof useAnalysisCommand>; onFact: () => void }) {
    const review = useAnalysisReview(c, a.recordingId)
    const [status, setStatus] = useState<StatusFilter>("pending")
    const [group, setGroup] = useState<ReviewGroup | "all">("all")
    const [flagged, setFlagged] = useState(false)
    const [picked, setPicked] = useState<string[]>([])
    // O item em correção volta a pendente: segue na tela até o mestre trocar de filtro.
    const [held, setHeld] = useState<string[]>([])
    const [batch, setBatch] = useState<AnalysisItem[] | null>(null)
    const [sharing, setSharing] = useState<AnalysisItem[] | null>(null)
    const items = a.items.filter((item) => item.review)
    const list = REVIEW_GROUPS.flatMap((g) => items.filter((item) => reviewGroupOf(item) === g)).filter((item) => (status === "all" || item.review!.status === status || held.includes(item.id)) && (group === "all" ? status !== "pending" || item.group !== "outside" : reviewGroupOf(item) === group) && (!flagged || item.review!.alerts.length > 0))
    // Só age sobre o que está na tela: o item que saiu do filtro não segue escolhido às escondidas.
    const pickable = list.filter(isPicked)
    const chosen = pickable.filter((item) => picked.includes(item.id))
    const pending = chosen.filter((item) => item.review!.status === "pending")
    const rejectable = pending.filter((item) => !item.review!.written)
    const refs = (rows: AnalysisItem[]) => rows.map((item) => ({ id: item.id, revision: item.review!.revision }))
    const clear = () => setPicked([])
    return (
        <div className="space-y-4" data-testid="analysis-review">
            <Publication analysis={a} editable={editable} command={command} />
            <AnalysisHistory c={c} analysis={a} />
            <DivergenceSummary campaignId={c.id} enabled={c.me.role === "owner" && items.length > 0 && !pendingCount(a.items)}>
                <Button size="sm" variant="outline" asChild>
                    <Link href={preparationHref(c.id, { area: "linha-do-tempo", compare: true })}>Comparar com o plano</Link>
                </Button>
            </DivergenceSummary>
            <GlassCard className="space-y-3 p-4">
                <OptionTabs aria-label="Situação" className="flex-wrap sm:w-fit" options={statusFilters} value={status} onChange={(value) => {
                    setStatus(value)
                    setHeld([])
                }} />
                <OptionTabs<ReviewGroup | "all">
                    aria-label="Tipo de item"
                    className="flex-wrap sm:w-fit"
                    options={[{ value: "all", label: "Tudo" }, ...REVIEW_GROUPS.map((value) => ({ value, label: `${reviewGroups[value]} (${items.filter((item) => reviewGroupOf(item) === value && item.review!.status === "pending" && !item.became).length})` }))]}
                    value={group}
                    onChange={setGroup}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CheckboxField checked={flagged} onChange={setFlagged}>
                        Só com alertas
                    </CheckboxField>
                    {editable && <FactButton onClick={onFact} />}
                </div>
                {editable && pickable.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                        <CheckboxField checked={chosen.length === pickable.length} onChange={(on) => setPicked(on ? pickable.map((item) => item.id) : [])} label="Selecionar todos">
                            {chosen.length ? `${chosen.length} de ${pickable.length}` : "Selecionar todos"}
                        </CheckboxField>
                        <Button size="sm" disabled={review.pending || !pending.length} onClick={() => setBatch(pending)}>
                            Aprovar ({pending.length})
                        </Button>
                        <Button size="sm" variant="outline" disabled={review.pending || !rejectable.length} onClick={() => review.send({ kind: "reject", items: refs(rejectable) }, clear)}>
                            Rejeitar ({rejectable.length})
                        </Button>
                        <Button size="sm" variant="outline" disabled={review.pending || !chosen.length} onClick={() => setSharing(chosen)}>
                            Quem vê
                        </Button>
                    </div>
                )}
            </GlassCard>
            {group === "outside" && <p className="text-sm text-muted-foreground">Planos, hipóteses e conversas que a análise não tratou como acontecimento. Se algum aconteceu de fato, leve-o para a história.</p>}
            {editable && (group === "state" || group === "all") && <StateApply analysis={a} items={items.filter((item) => item.group === "state")} review={review} />}
            {list.length ? (
                <ul className="space-y-3" aria-label="Itens em revisão">
                    {list.map((item) => (
                        <li key={item.id}>
                            <ReviewItem
                                c={c}
                                analysis={a}
                                item={item}
                                label={itemLabels[item.group]}
                                editable={editable}
                                review={review}
                                picked={picked.includes(item.id)}
                                onPick={isPicked(item) ? (on) => setPicked(on ? [...picked, item.id] : picked.filter((id) => id !== item.id)) : undefined}
                                onShare={() => setSharing([item])}
                                onCorrect={() => setHeld([...held, item.id])}
                            />
                        </li>
                    ))}
                </ul>
            ) : (
                <EmptyState icon={ClipboardCheck} title={status === "pending" ? "Nada pendente aqui" : "Nenhum item com esses filtros"} />
            )}
            {batch && (
                <BatchApplyDialog
                    c={c}
                    rid={a.recordingId}
                    items={batch}
                    onClose={() => {
                        setBatch(null)
                        clear()
                    }}
                />
            )}
            {review.conflict && <ChangedDialog review={review} />}
            {sharing && (
                <VisibilityDialog
                    members={c.members.filter((m) => m.role === "player")}
                    initial={sharing[0]!.review!.visibility}
                    count={sharing.length}
                    pending={review.pending}
                    onClose={() => setSharing(null)}
                    onSave={(visibility) =>
                        review.send({ kind: "visibility", items: refs(sharing), visibility }, () => {
                            setSharing(null)
                            clear()
                        })
                    }
                />
            )}
        </div>
    )
}

/** O mestre mudou o trecho no diário depois de aprovar, ou pode tê-lo escrito antes: nada é trocado sem ele escolher. */
function ChangedDialog({ review }: { review: Review }) {
    const [choice, setChoice] = useState<OnChanged>("keep")
    const withdrawing = review.conflict?.command.kind === "withdraw"
    const unknown = review.conflict?.unknown
    const reason = unknown ? "Não dá para saber se ele é o que a aprovação acrescentou ou um que você escreveu." : "Você alterou ou repetiu o texto depois de aprovar."
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && review.resolve(null)}
            title={unknown ? "Este texto pode ser seu" : "Este trecho mudou no diário"}
            description={`${reason} ${!withdrawing ? "Escolha o que fazer com a correção." : unknown ? "Ele fica como está. Se não aconteceu, apague-o no diário." : "O trecho fica como está; situação, relações e marcas que vieram deste item são retiradas."}`}
            confirmLabel={withdrawing ? "Retirar o resto" : "Aprovar"}
            pending={review.pending}
            onConfirm={() => review.resolve(withdrawing ? "keep" : choice)}
        >
            {!withdrawing && (
                <div role="group" aria-label="O que fazer com o trecho">
                    <GlassSelector className="max-w-full flex-wrap" size="sm" layoutId="analysis-changed" options={[{ value: "keep", label: "Manter o texto do diário" }, { value: "append", label: "Acrescentar a correção" }]} value={choice} onChange={(value) => setChoice(value as OnChanged)} />
                </div>
            )}
        </ConfirmDialog>
    )
}

/** O que está no ar e o que a próxima publicação leva. */
function Publication({ analysis: a, editable, command }: { analysis: SessionAnalysis; editable: boolean; command: ReturnType<typeof useAnalysisCommand> }) {
    const [confirm, setConfirm] = useState<"publish" | "unpublish" | null>(null)
    const revision = a.revision ?? 0
    const approved = a.items.filter((item) => isPublishable(item) && item.review?.status === "approved")
    const shown = approved.filter((item) => item.review!.visibility.mode !== "master")
    const pending = pendingCount(a.items.filter(isPublishable))
    const risky = shown.filter((item) => item.review!.alerts.length)
    const live = a.versions?.find((version) => version.live)
    const leaving = Object.values(live?.seen ?? {}).reduce((sum, count) => sum + count, 0)
    const leaves = leaving ? `${leaving} ${leaving === 1 ? "item deixa" : "itens deixam"} de aparecer para os jogadores (${versionContents(live!.seen!)})` : "nenhum item dela aparece hoje para os jogadores"
    const busy = ACTIVE_ANALYSIS.includes(a.status as AnalysisStatus)
    return (
        <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
                <h2 className="font-semibold">Publicação</h2>
                <p className="text-sm text-muted-foreground">
                    {a.published ? `Versão ${a.published} no ar para os jogadores.` : "Nada publicado ainda."} {approved.length} {approved.length === 1 ? "item aprovado" : "itens aprovados"}, {shown.length} com jogadores escolhidos para ver.
                </p>
            </div>
            {editable && (
                <div className="flex flex-wrap gap-2">
                    {a.published > 0 && (
                        <Button variant="outline" disabled={command.pending} onClick={() => setConfirm("unpublish")}>
                            Despublicar
                        </Button>
                    )}
                    <Button disabled={command.pending || busy || !shown.length} onClick={() => setConfirm("publish")}>
                        {a.published ? "Publicar nova versão" : "Publicar análise"}
                    </Button>
                </div>
            )}
            <ConfirmDialog
                open={confirm === "publish"}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={a.published ? "Publicar nova versão?" : "Publicar a análise?"}
                description={`Os jogadores escolhidos passam a ver ${shown.length} ${shown.length === 1 ? "item" : "itens"}.${pending ? ` ${pending} ${pending === 1 ? "item pendente fica" : "itens pendentes ficam"} de fora.` : ""} As propostas para o diário são publicadas à parte.`}
                confirmLabel="Publicar"
                pending={command.pending}
                onConfirm={() => command.send("publish", revision, {}, () => setConfirm(null))}
            >
                {risky.length > 0 && (
                    <p role="alert" className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
                        {risky.length === 1 ? "1 item tem alerta" : `${risky.length} itens têm alertas`}: confira se nenhum revela um segredo.
                    </p>
                )}
            </ConfirmDialog>
            <ConfirmDialog
                open={confirm === "unpublish"}
                onOpenChange={(open) => !open && setConfirm(null)}
                title="Despublicar a análise?"
                description={`A versão ${a.published} sai do ar${live ? `: ${leaves}` : ""}. O histórico de versões, o rascunho com as suas revisões e as entradas do diário permanecem.`}
                confirmLabel="Despublicar"
                variant="destructive"
                pending={command.pending}
                onConfirm={() => command.send("unpublish", revision, {}, () => setConfirm(null))}
            />
        </GlassCard>
    )
}

"use client"

import { useState } from "react"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { ACTIVE_ANALYSIS, type AnalysisStatus, type ItemStatus } from "../../analysis/constants"
import type { AnalysisItem, SessionAnalysis } from "../../analysis/types"
import { useAnalysisReview, type useAnalysisCommand } from "../../hooks/useSessionAnalysis"
import type { Campaign } from "../../types"
import { AnalysisHistory, versionContents } from "./AnalysisHistory"
import { ReviewItem } from "./ReviewItem"
import { VisibilityDialog } from "./VisibilityDialog"

type Group = AnalysisItem["group"]
const groupLabels: Record<Group, string> = { wiki: "Diário", recap: "Resumo", analysis: "Análise", feat: "Feitos", highlight: "Destaques", plan: "Roteiro", state: "Situação atual", outside: "Fora da história" }
const GROUPS = Object.keys(groupLabels) as Group[]
type StatusFilter = ItemStatus | "all"
const statusFilters: { value: StatusFilter; label: string }[] = [{ value: "pending", label: "Pendentes" }, { value: "approved", label: "Aprovados" }, { value: "rejected", label: "Rejeitados" }, { value: "all", label: "Todos" }]
export const pendingCount = (items: AnalysisItem[]) => items.filter((item) => item.review?.status === "pending").length

/** Revisão do mestre (DND-103): por item ou em lote. As propostas para o diário são aprovadas uma a uma, com a comparação. */
export function AnalysisReview({ c, analysis: a, editable, command }: { c: Campaign; analysis: SessionAnalysis; editable: boolean; command: ReturnType<typeof useAnalysisCommand> }) {
    const review = useAnalysisReview(c, a.recordingId)
    const [status, setStatus] = useState<StatusFilter>("pending")
    const [group, setGroup] = useState<Group | "all">("all")
    const [flagged, setFlagged] = useState(false)
    const [picked, setPicked] = useState<string[]>([])
    const [sharing, setSharing] = useState<AnalysisItem[] | null>(null)
    const items = a.items.filter((item) => item.review)
    const list = GROUPS.flatMap((g) => items.filter((item) => item.group === g)).filter((item) => (status === "all" || item.review!.status === status) && (group === "all" || item.group === group) && (!flagged || item.review!.alerts.length > 0))
    // Só age sobre o que está na tela: o item que saiu do filtro não segue escolhido às escondidas.
    const chosen = list.filter((item) => picked.includes(item.id))
    const pending = chosen.filter((item) => item.review!.status === "pending")
    const approvable = pending.filter((item) => item.group !== "wiki")
    const refs = (rows: AnalysisItem[]) => rows.map((item) => ({ id: item.id, revision: item.review!.revision }))
    const clear = () => setPicked([])
    return (
        <div className="space-y-4" data-testid="analysis-review">
            <Publication analysis={a} editable={editable} command={command} />
            <AnalysisHistory c={c} analysis={a} />
            <GlassCard className="space-y-3 p-4">
                <div role="group" aria-label="Situação">
                    <GlassSelector className="max-w-full flex-wrap" size="sm" layoutId="analysis-review-status" options={statusFilters} value={status} onChange={(value) => setStatus(value as StatusFilter)} />
                </div>
                <div role="group" aria-label="Tipo de item">
                    <GlassSelector
                        className="max-w-full flex-wrap"
                        size="sm"
                        layoutId="analysis-review-group"
                        options={[{ value: "all", label: "Tudo" }, ...GROUPS.map((value) => ({ value: value as string, label: `${groupLabels[value]} (${pendingCount(items.filter((item) => item.group === value))})` }))]}
                        value={group as string}
                        onChange={(value) => setGroup(value as Group | "all")}
                    />
                </div>
                <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={flagged} onCheckedChange={setFlagged} aria-label="Só com alertas" /> Só com alertas
                </label>
                {editable && list.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                        <label className="flex items-center gap-2 text-sm">
                            <Checkbox checked={chosen.length === list.length} onCheckedChange={(on) => setPicked(on ? list.map((item) => item.id) : [])} aria-label="Selecionar todos" />
                            {chosen.length ? `${chosen.length} de ${list.length}` : "Selecionar todos"}
                        </label>
                        <Button size="sm" disabled={review.pending || !approvable.length} onClick={() => review.send({ kind: "approve", items: refs(approvable) }, clear)}>
                            Aprovar ({approvable.length})
                        </Button>
                        <Button size="sm" variant="outline" disabled={review.pending || !pending.length} onClick={() => review.send({ kind: "reject", items: refs(pending) }, clear)}>
                            Rejeitar ({pending.length})
                        </Button>
                        <Button size="sm" variant="outline" disabled={review.pending || !chosen.length} onClick={() => setSharing(chosen)}>
                            Quem vê
                        </Button>
                        {pending.length > approvable.length && <p className="w-full text-xs text-muted-foreground">As propostas para o diário são aprovadas uma a uma, depois de conferir a comparação.</p>}
                    </div>
                )}
            </GlassCard>
            {list.length ? (
                <ul className="space-y-3" aria-label="Itens em revisão">
                    {list.map((item) => (
                        <li key={item.id}>
                            <ReviewItem
                                c={c}
                                analysis={a}
                                item={item}
                                label={groupLabels[item.group]}
                                editable={editable}
                                review={review}
                                picked={picked.includes(item.id)}
                                onPick={(on) => setPicked(on ? [...picked, item.id] : picked.filter((id) => id !== item.id))}
                                onShare={() => setSharing([item])}
                            />
                        </li>
                    ))}
                </ul>
            ) : (
                <EmptyState icon={ClipboardCheck} title={status === "pending" ? "Nada pendente aqui" : "Nenhum item com esses filtros"} />
            )}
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

/** O que está no ar e o que a próxima publicação leva. */
function Publication({ analysis: a, editable, command }: { analysis: SessionAnalysis; editable: boolean; command: ReturnType<typeof useAnalysisCommand> }) {
    const [confirm, setConfirm] = useState<"publish" | "unpublish" | null>(null)
    const revision = a.revision ?? 0
    const approved = a.items.filter((item) => item.group !== "wiki" && item.review?.status === "approved")
    const shown = approved.filter((item) => item.review!.visibility.mode !== "master")
    const pending = pendingCount(a.items.filter((item) => item.group !== "wiki"))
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

"use client"

import { useState } from "react"
import { Eye, History, Loader2, Lock, Save } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { useCampaignPlanVersions, type useCampaignPlanVersionActions } from "../../../hooks/useCampaignPlan"
import { PLAN_LIMITS, PLAN_VERSION_LABELS } from "../../../plan/constants"
import type { PlanVersionDto } from "../../../plan/types"
import { useTimelineActions } from "./timeline-context"
import { countsText } from "./timeline-ui"

export const versionDate = (at: string) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
export const versionTitle = ({ kind, name }: Pick<PlanVersionDto, "kind" | "name">) => name || PLAN_VERSION_LABELS[kind]

export function RestoreDialog({ version, pending, onConfirm, onClose }: { version: PlanVersionDto; pending: boolean; onConfirm: () => void; onClose: () => void }) {
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => !next && onClose()}
            title={`Restaurar “${versionTitle(version)}”?`}
            description={`O plano volta a ser o de ${versionDate(version.createdAt)}. O de agora fica guardado nas versões, e o que já aconteceu na campanha não muda.`}
            confirmLabel="Restaurar"
            pending={pending}
            onConfirm={onConfirm}
        />
    )
}

export function VersionsDialog({ actions, onView, onClose }: { actions: ReturnType<typeof useCampaignPlanVersionActions>; onView: (version: number) => void; onClose: () => void }) {
    const { campaign, editable, originalVersion } = useTimelineActions()
    const list = useCampaignPlanVersions(campaign.id, true)
    const [name, setName] = useState("")
    const [fixing, setFixing] = useState(false)
    const { save } = actions
    return (
        <GlassModal open onOpenChange={(next) => !next && onClose()}>
            <GlassModalContent size="lg">
                <GlassModalHeader>
                    <GlassModalTitle>Versões do plano</GlassModalTitle>
                    <GlassModalDescription>O plano original não muda mais depois de definido. As cópias automáticas guardam as {PLAN_LIMITS.autoVersions} mais recentes; o original e as versões com nome ficam para sempre.</GlassModalDescription>
                </GlassModalHeader>
                {editable && (
                    <div className="mt-4 space-y-3">
                        {originalVersion === null && (
                            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">
                                <p className="min-w-0 flex-1 basis-56">Quando o plano estiver do seu jeito, guarde-o como referência do que você pretendia.</p>
                                <Button size="sm" onClick={() => setFixing(true)}>
                                    <Lock aria-hidden /> Definir como plano original
                                </Button>
                            </div>
                        )}
                        <form
                            className="flex gap-2"
                            onSubmit={(event) => {
                                event.preventDefault()
                                event.stopPropagation()
                                if (name.trim() && !save.isPending) save.mutate({ kind: "manual", name: name.trim() }, { onSuccess: () => setName("") })
                            }}
                        >
                            <Input value={name} maxLength={PLAN_LIMITS.versionName} aria-label="Nome da versão" placeholder="Antes da sessão 12…" onChange={(event) => setName(event.target.value)} />
                            <Button type="submit" variant="outline" disabled={!name.trim() || save.isPending}>
                                {save.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Salvar versão
                            </Button>
                        </form>
                    </div>
                )}
                <div className="mt-4">
                    {list.isPending ? (
                        <Loader2 className="mx-auto size-5 animate-spin text-white/50" aria-label="Carregando versões" />
                    ) : list.isError ? (
                        <ErrorState card size="sm" title="Não foi possível carregar as versões." onRetry={() => void list.refetch()} isRetrying={list.isFetching} />
                    ) : !list.data.length ? (
                        <p className="py-4 text-center text-sm text-white/60">Nenhuma versão guardada ainda.</p>
                    ) : (
                        <ul className="space-y-2" aria-label="Versões guardadas">
                            {list.data.map((version) => (
                                <li key={version.version} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2.5 text-sm">
                                    {version.kind === "original" ? <Lock className="size-4 shrink-0 text-primary" aria-hidden /> : <History className="size-4 shrink-0 text-white/50" aria-hidden />}
                                    <div className="min-w-0 flex-1">
                                        <p className="break-words font-medium text-white">{versionTitle(version)}</p>
                                        <p className="text-xs text-white/60">
                                            {versionDate(version.createdAt)} · {countsText(version.counts) || "vazio"}
                                        </p>
                                    </div>
                                    <Button size="sm" variant="ghost" aria-label={`Ver ${versionTitle(version)} de ${versionDate(version.createdAt)}`} onClick={() => onView(version.version)}>
                                        <Eye aria-hidden /> Ver
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <ConfirmDialog
                    open={fixing}
                    onOpenChange={setFixing}
                    title="Definir como plano original?"
                    description="O plano de agora vira a referência do que você pretendia e não pode ser trocado depois. Você continua editando normalmente."
                    confirmLabel="Definir"
                    pending={save.isPending}
                    onConfirm={() => save.mutate({ kind: "original" }, { onSettled: () => setFixing(false) })}
                />
            </GlassModalContent>
        </GlassModal>
    )
}

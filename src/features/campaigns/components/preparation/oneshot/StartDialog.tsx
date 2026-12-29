"use client"

import { useState } from "react"
import { ArrowLeft, FileStack, Loader2, Sparkles } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { apiErrorMessage } from "@/lib/api"
import { useMaterialActions } from "../../../hooks/useCampaignMaterials"
import { useOneShotEstimate, type OneShotActions } from "../../../hooks/useCampaignOneShot"
import { useCampaignStructure, useStructureActions } from "../../../hooks/useCampaignStructure"
import { useMaterialUploads } from "../../../hooks/useMaterialUploads"
import { ONE_SHOT_STEP_LABELS } from "../../../oneshot/constants"
import type { OneShotEstimateDto } from "../../../oneshot/dto"
import { READY_LEVEL_HINTS, READY_LEVEL_LABELS, READY_LEVELS, type ReadyLevel } from "../../../ready/constants"
import type { StructureStartInput } from "../../../structure/schema"
import type { Campaign } from "../../../types"
import { AddMaterialsDialog } from "../materials/AddMaterialsDialog"
import { costText } from "../materials/materials-ui"
import { MaterialUploadList } from "../materials/MaterialUploadList"
import { LimitField, parseLimit } from "../ready/LimitField"
import { StructureSetup } from "../structure/StructureSetup"
import { StructureSkeleton } from "../structure/StructureSkeletons"
import { useUpdateHold } from "@/features/desktop/update-activity"

/** Só a próxima etapa tem preço agora. O resto depende dela e aparece assim, nunca como zero. */
function Estimate({ data }: { data: OneShotEstimateDto }) {
    if (!data.step) return <>Não falta nada para preparar.</>
    return (
        <>
            <p className="font-medium text-white">
                {ONE_SHOT_STEP_LABELS[data.step]}: {data.usd === null ? (data.partial ? "não há como estimar o custo antes" : "sem custo de IA") : `cerca de ${costText(data.usd)}${data.partial ? ", mais o que está sem estimativa" : ""}`}.
            </p>
            {data.later.length > 0 && <p className="mt-1 text-xs text-white/60">Só dá para estimar depois: {data.later.map((step) => ONE_SHOT_STEP_LABELS[step]).join(", ")}.</p>}
        </>
    )
}

/** De que a one-shot parte, até onde ir e quanto gastar (DND-174). Com a história já escrita, só as duas últimas. */
export function StartDialog({ campaign, needsStory, actions, onClose }: { campaign: Campaign; needsStory: boolean; actions: OneShotActions; onClose: () => void }) {
    const [asksStory] = useState(needsStory)
    const [story, setStory] = useState<StructureStartInput | null>(null)
    const [step, setStep] = useState<"story" | "level">(asksStory ? "story" : "level")
    const [level, setLevel] = useState<ReadyLevel>("reuse")
    const [limited, limit] = useState(false)
    const [typed, setTyped] = useState("5")
    const [dirty, setDirty] = useState(false)
    useUpdateHold("preparation", dirty)
    const [leaving, setLeaving] = useState(false)
    const [adding, setAdding] = useState(false)
    const structure = useCampaignStructure(campaign.id, asksStory)
    const setup = useStructureActions(campaign.id, structure.data?.run?.revision ?? 0)
    const materials = useMaterialActions(campaign.id)
    const uploads = useMaterialUploads(campaign.id)
    const limitUsd = limited ? parseLimit(typed) : null
    const estimate = useOneShotEstimate(campaign.id, step === "level" ? { level, story } : null)
    const close = () => (actions.busy ? undefined : dirty ? setLeaving(true) : onClose())
    const start = async () => {
        if (await actions.start({ level, story, limitUsd })) onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="xl" data-testid="one-shot-start">
                <GlassModalHeader>
                    <GlassModalTitle>Preparar one-shot</GlassModalTitle>
                    <GlassModalDescription>{step === "story" ? "Escolha materiais, escreva uma ideia ou use os dois." : "O que já está pronto não é refeito, e nada é revelado aos jogadores. Você aprova a história e as sessões."}</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[65dvh] space-y-4 overflow-y-auto pr-1 text-sm">
                    {asksStory && (
                        // Continua montado: voltar para mudar a ideia não apaga o que foi escrito.
                        <div hidden={step !== "story"} className="space-y-3">
                            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                                <FileStack aria-hidden /> Adicionar materiais
                            </Button>
                            <MaterialUploadList uploads={uploads} />
                            {structure.data ? (
                                <StructureSetup
                                    campaignId={campaign.id}
                                    format={campaign.format}
                                    level={campaign.defaults?.level}
                                    data={structure.data}
                                    actions={setup}
                                    onMaterials={() => setAdding(true)}
                                    onDirty={setDirty}
                                    submit={(input) => {
                                        setStory(input)
                                        setStep("level")
                                    }}
                                />
                            ) : structure.isError ? (
                                <ErrorState card size="sm" title="Não foi possível carregar." description={apiErrorMessage(structure.error, "Verifique a conexão e tente de novo.")} onRetry={() => void structure.refetch()} isRetrying={structure.isFetching} />
                            ) : (
                                <StructureSkeleton />
                            )}
                        </div>
                    )}
                    {step === "level" && (
                        <>
                            <div className="space-y-1.5">
                                <OptionTabs<ReadyLevel> aria-label="Até onde preparar" value={level} options={READY_LEVELS.map((value) => ({ value, label: READY_LEVEL_LABELS[value] }))} onChange={setLevel} />
                                <p className="text-xs text-white/60">{READY_LEVEL_HINTS[level]}</p>
                            </div>
                            <div role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-white/80">
                                {estimate.isFetching ? (
                                    <>
                                        <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                                    </>
                                ) : estimate.data ? (
                                    <Estimate data={estimate.data} />
                                ) : (
                                    "Não foi possível estimar o custo agora."
                                )}
                            </div>
                            <LimitField limited={limited} typed={typed} onLimited={limit} onTyped={setTyped} hint="Antes de cada etapa, o que ela deve custar é comparado com o que resta. Se passar, a preparação para e pergunta." />
                        </>
                    )}
                </div>
                {step === "level" && (
                    <GlassModalFooter>
                        {asksStory && (
                            <Button variant="ghost" className="mr-auto" disabled={actions.busy} onClick={() => setStep("story")}>
                                <ArrowLeft aria-hidden /> Voltar
                            </Button>
                        )}
                        <Button variant="ghost" disabled={actions.busy} onClick={close}>
                            Cancelar
                        </Button>
                        <Button disabled={actions.busy || estimate.isFetching || estimate.data?.step === null || (limited && limitUsd === null)} onClick={() => void start()}>
                            <Sparkles aria-hidden /> Começar
                        </Button>
                    </GlassModalFooter>
                )}
                {adding && <AddMaterialsDialog actions={materials} onFiles={uploads.add} onClose={() => setAdding(false)} />}
                <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Sair sem começar?" description="O que você escreveu nesta janela será descartado. Os materiais enviados continuam na biblioteca." confirmLabel="Descartar" variant="destructive" onConfirm={onClose} />
            </GlassModalContent>
        </GlassModal>
    )
}

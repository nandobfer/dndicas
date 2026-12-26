"use client"

import { useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { CAST_LIMITS, PREPARE_IMAGES, PREPARE_IMAGES_LABELS, type PrepareImages } from "../../../cast/constants"
import type { PlacementEstimateDto } from "../../../cast/distribution/dto"
import type { CastEstimateDto, CastMemberDto } from "../../../cast/dto"
import { useCastEstimate, type CastActions } from "../../../hooks/useCampaignCast"
import { useCastDistribution, useDistributionActions, usePlacementEstimate } from "../../../hooks/useCastDistribution"
import { costText, plural } from "../materials/materials-ui"

function summary({ sheets, records, writes, fixes, images }: CastEstimateDto): string {
    return [
        sheets > 0 && plural(sheets, ["ficha nova", "fichas novas"]),
        records > 0 && plural(records, ["registro no mundo", "registros no mundo"]),
        writes > 0 && `${plural(writes, ["ficha escrita", "fichas escritas"])} pela IA`,
        fixes > 0 && plural(fixes, ["ficha a corrigir", "fichas a corrigir"]),
        images > 0 && plural(images, ["imagem gerada", "imagens geradas"]),
    ]
        .filter(Boolean)
        .join(", ")
}

function placementText({ scenes, usd }: PlacementEstimateDto): string {
    const fresh = scenes.filter((scene) => !scene.reused).length
    const later = "Vale uma análise por cena desta sessão, inclusive as que você ligar depois."
    if (!scenes.length) return `Nenhuma cena com mapa ainda. ${later}`
    return `${plural(fresh, ["análise nova", "análises novas"])}. ${usd === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado: ${costText(usd)}.`} ${later}`
}

/** O que vai ser feito e quanto custa, antes de qualquer gasto. */
export function CastPrepareDialog({ campaignId, sessionId, members, initial = "existing", fix, actions, onClose }: { campaignId: string; sessionId: string; members: readonly CastMemberDto[]; initial?: PrepareImages; fix?: true; actions: CastActions; onClose: () => void }) {
    const [images, setImages] = useState<PrepareImages>(initial)
    const batch = members.slice(0, CAST_LIMITS.batch)
    const input = { items: batch.map(({ id, revision }) => ({ id, revision })), images, ...(fix ? { fix } : {}) }
    const estimate = useCastEstimate(campaignId, sessionId, input)
    const { data } = estimate
    const nothing = data?.participants === 0
    const ai = useCastDistribution(campaignId, sessionId).data?.ai
    const placement = useDistributionActions(campaignId, sessionId)
    /** Só o que o mestre mudou nesta janela; sem mudança, vale a última escolha da campanha. */
    const [choice, choose] = useState<boolean | null>(null)
    const model = ai?.available ? ai.model : null
    const place = model !== null && (choice ?? ai?.wanted ?? false)
    const analyses = usePlacementEstimate(campaignId, sessionId, null, place)
    const busy = actions.busy || placement.busy
    const start = async () => {
        // Se o preparo for recusado, a caixa continua como ele a deixou.
        choose(place)
        // A autorização vem antes: o preparo pode terminar logo, e a distribuição já a procura.
        if (model && !(await placement.authorise(place ? (analyses.data?.model ?? model) : null))) return
        if ((await actions.prepare(input)) === "saved") onClose()
        else if (place) await placement.authorise(null)
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !busy && onClose()}>
            <GlassModalContent size="lg" data-testid="cast-prepare">
                <GlassModalHeader>
                    <GlassModalTitle>{batch.length === 1 ? `Preparar ${batch[0]!.name}` : `Preparar ${plural(batch.length, ["participante", "participantes"])}`}</GlassModalTitle>
                    <GlassModalDescription>As fichas vão para NPCs da campanha e só você as vê. O que já está pronto não é refeito.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    <div className="space-y-1.5">
                        <span className="block text-sm font-medium text-white">Imagens</span>
                        <OptionTabs aria-label="Imagens" value={images} options={PREPARE_IMAGES.map((value) => ({ value, label: PREPARE_IMAGES_LABELS[value] }))} onChange={setImages} />
                    </div>
                    <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
                        {estimate.isFetching ? (
                            <>
                                <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                            </>
                        ) : !data ? (
                            "Não foi possível estimar o custo agora."
                        ) : nothing ? (
                            "Não falta nada para quem você escolheu."
                        ) : (
                            <>
                                {summary(data) || "Só imagens que já existem"}. {data.usd === null ? "Não há como estimar o custo com o modelo escolhido." : data.usd === 0 ? "Sem custo de texto." : `Custo estimado das fichas: até ${costText(data.usd)}, com a correção do que não fechar.`}
                                {data.images > 0 && (data.generator ? " Cada imagem gerada pode ser cobrada pelo provedor." : " A geração de imagens está fora do ar: as fichas ficam prontas sem elas.")}
                            </>
                        )}
                    </p>
                    {model && !nothing && (
                        <div className="space-y-1.5 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
                            <label className="flex items-center gap-3 font-medium text-white">
                                <Checkbox checked={place} aria-label="Posicionar com IA nas cenas" onCheckedChange={(value) => choose(value === true)} /> Posicionar com IA nas cenas
                            </label>
                            <p role="status" className="text-xs text-white/70">
                                {!place ? "Com as fichas prontas, os tokens entram nos rascunhos das cenas sem IA e sem custo." : analyses.isFetching ? "Calculando o custo…" : !analyses.data ? "Não foi possível estimar o custo das análises agora." : placementText(analyses.data)}
                            </p>
                        </div>
                    )}
                    {members.length > batch.length && <p className="text-xs text-white/60">Vão os {CAST_LIMITS.batch} primeiros. Prepare os outros depois.</p>}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={busy || estimate.isFetching || nothing || (place && (analyses.isFetching || !analyses.data))} onClick={() => void start()}>
                        <Sparkles aria-hidden /> Preparar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

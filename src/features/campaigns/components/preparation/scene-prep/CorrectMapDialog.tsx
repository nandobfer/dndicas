"use client"

import { useState } from "react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { randomId } from "@/lib/random-id"
import { sourceUrl, usePlaceActions, useScenesUsing } from "../../../hooks/useCampaignScenePrep"
import type { MapItem } from "../../../maps/schema"
import type { Exposure } from "../../../scene-prep/constants"
import { isUntouched, keepsGeometry } from "../../../scene-prep/edit"
import { NO_EDIT } from "../../../scene-prep/schema"
import { plural } from "../materials/materials-ui"
import { EXPOSURE_OPTIONS } from "./ExposureReview"
import { ImageCropper } from "./ImageCropper"
import { MasterOnlyCheck } from "./MasterOnlyCheck"

/**
 * Corrige a imagem de um mapa pronto e diz quem pode vê-la. A versão de antes continua guardada. `keepScenes`: nenhuma cena vem
 * marcada para trocar de imagem. `onSaved` recebe a versão que ficou com a correção, ou a mesma quando só a marca mudou.
 */
export function CorrectMapDialog({ campaignId, map, keepScenes = false, onSaved, onClose }: { campaignId: string; map: MapItem; keepScenes?: boolean; onSaved?: (versionId: string) => void; onClose: () => void }) {
    const actions = usePlaceActions(campaignId)
    const using = useScenesUsing(campaignId, map.id, map.versionId)
    const [edit, setEdit] = useState(NO_EDIT)
    const [exposure, setExposure] = useState<Exposure | null>(map.exposure ?? null)
    /** As cenas em que o mestre mudou a escolha de início. */
    const [flipped, flip] = useState<ReadonlySet<string>>(new Set())
    const swaps = (id: string) => flipped.has(id) === keepScenes
    // Repetir depois de uma falha de rede continua o mesmo pedido.
    const [operation, renew] = useState(randomId)
    const untouched = isUntouched(edit)
    const kept = keepsGeometry(edit)
    const scenes = using.data ?? []
    const [allowed, allow] = useState(false)
    const live = !untouched && kept && scenes.some(({ id, onTable }) => onTable && swaps(id))
    /** A imagem corrigida entraria na mesa agora, e ela é só do mestre. */
    const secret = live && exposure === "master"
    const change = (next: typeof edit) => {
        setEdit(next)
        renew(randomId())
    }
    const save = async () => {
        if (untouched) {
            const answer = await actions.expose({ target: "map", id: map.id, versionId: map.versionId, exposure })
            if (!answer.ok) return
            if (answer.data.shown && exposure === "master") toast.warning("Marcado, mas os jogadores já veem este mapa na mesa. Ative outra cena para tirá-lo de lá.")
            else toast.success("Classificação salva.")
            onSaved?.(map.versionId)
        } else {
            const answer = await actions.correct(map.id, operation, { versionId: map.versionId, edit, exposure, scenes: kept ? scenes.flatMap(({ id }) => (swaps(id) ? [id] : [])) : [], confirmed: secret && allowed })
            if (!answer.ok) return
            toast.success(answer.data.calibrated ? `Imagem corrigida${answer.data.scenes ? ` em ${plural(answer.data.scenes, ["cena", "cenas"])}` : ""}.${live ? " A mesa já mostra a nova." : ""}` : "Imagem corrigida. Calibre a grade desta versão.")
            onSaved?.(answer.data.versionId)
        }
        onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="full" data-testid="correct-map">
                <GlassModalHeader>
                    <GlassModalTitle>Corrigir imagem · {map.name}</GlassModalTitle>
                    <GlassModalDescription>Cobrir mantém a grade e as paredes. Recortar ou girar cria uma versão que pede nova calibração.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[65dvh] space-y-4 overflow-y-auto pr-1 text-sm text-white/80">
                    {map.video ? <p>Um mapa em vídeo não pode ser recortado nem coberto. Você ainda pode dizer quem pode ver.</p> : <ImageCropper src={sourceUrl(campaignId, { source: "map", id: map.id, versionId: map.versionId })} alt={map.name} edit={edit} onChange={change} disabled={actions.busy} />}
                    <div className="space-y-1.5">
                        <p className="font-medium text-white">Quem pode ver</p>
                        <OptionTabs aria-label="Quem pode ver" options={EXPOSURE_OPTIONS} value={exposure ?? ("" as Exposure)} onChange={setExposure} disabled={actions.busy} />
                        {!exposure && <p className="text-xs text-amber-200">Ninguém conferiu esta imagem ainda.</p>}
                    </div>
                    {!untouched && !kept && scenes.length > 0 && <p className="text-amber-200">As cenas que usam este mapa continuam com a imagem de antes.</p>}
                    {!untouched && kept && using.isError && <p className="text-amber-200">Não foi possível ver quais cenas usam este mapa: nenhuma será trocada.</p>}
                    {!untouched && kept && scenes.length > 0 && (
                        <fieldset className="space-y-2">
                            <legend className="font-medium text-white">Trocar também nestas cenas</legend>
                            {scenes.map(({ id, name, onTable }) => (
                                <div key={id} className="flex items-center gap-2">
                                    <Checkbox
                                        id={`correct-${id}`}
                                        checked={swaps(id)}
                                        onCheckedChange={() => {
                                            const next = new Set(flipped)
                                            if (!next.delete(id)) next.add(id)
                                            flip(next)
                                        }}
                                    />
                                    <label htmlFor={`correct-${id}`} className="min-w-0 break-words">
                                        {name}
                                        {onTable && <span className="text-xs text-amber-200"> · na mesa: o grupo vê a troca na hora</span>}
                                    </label>
                                </div>
                            ))}
                        </fieldset>
                    )}
                    {secret && <MasterOnlyCheck names={[map.name]} checked={allowed} onChange={allow} />}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || (secret && !allowed) || (untouched ? exposure === (map.exposure ?? null) : kept && using.isPending)} onClick={() => void save()}>
                        {untouched ? "Salvar quem pode ver" : "Salvar imagem corrigida"}
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

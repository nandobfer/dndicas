"use client"

import { toast } from "sonner"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { usePlaceActions } from "../../../hooks/useCampaignScenePrep"
import type { Material } from "../../../media/schema"
import type { Exposure } from "../../../scene-prep/constants"
import { EXPOSURE_OPTIONS } from "./ExposureReview"

/** Quem pode ver uma imagem da biblioteca. Marcar não mostra nem esconde nada sozinho. */
export function ImageExposure({ campaignId, item, disabled, onSaved }: { campaignId: string; item: Material; disabled: boolean; onSaved: (exposure: Exposure) => void }) {
    const actions = usePlaceActions(campaignId)
    const choose = (exposure: Exposure) =>
        void actions.expose({ target: "image", id: item.id, exposure }).then((answer) => {
            if (!answer.ok) return
            if (answer.data.shown && exposure === "master") toast.warning("Marcada, mas ela já foi apresentada. Revogue o acesso para tirá-la dos jogadores.")
            onSaved(exposure)
        })
    return (
        <div className="space-y-1.5">
            <OptionTabs size="xs" aria-label="Quem pode ver esta imagem" options={EXPOSURE_OPTIONS} value={item.exposure ?? ("" as Exposure)} disabled={disabled || actions.busy} onChange={choose} />
            {!item.exposure && <p className="text-xs text-white/60">Não conferida: ninguém disse ainda se os jogadores podem ver.</p>}
        </div>
    )
}

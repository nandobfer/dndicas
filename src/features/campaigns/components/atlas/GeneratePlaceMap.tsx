"use client"

import { lazy, Suspense, useState } from "react"
import { WandSparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import type { AtlasPlaceDto } from "../../atlas/types"
import type { AtlasActions } from "../../hooks/useCampaignAtlas"
import type { Campaign } from "../../types"

const Battlemap = lazy(() => import("../battlemaps/BattlemapWindow"))

/** Um lugar sem mapa pode ganhar um pelo Battlemaps. Nada é gerado sem o mestre pedir e confirmar lá dentro. */
export function GeneratePlaceMap({ campaign, place, brief, actions }: { campaign: Campaign; place: AtlasPlaceDto; brief: string; actions: AtlasActions }) {
    const [open, setOpen] = useState(false)
    const master = place.master!
    return (
        <>
            {!master.map && (
                <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => setOpen(true)}>
                    <WandSparkles aria-hidden /> Gerar mapa com IA
                </Button>
            )}
            {open && (
                <Suspense fallback={<span role="status" className="text-xs text-white/60">Abrindo Battlemaps…</span>}>
                    <Battlemap
                        campaign={campaign}
                        request={{ name: place.title.slice(0, 120), description: brief }}
                        onSaved={(map) => {
                            if (!master.map) void actions.updatePlace(place.id, master.revision, { map: { mapId: map.mapId, versionId: map.versionId } }).then(({ ok }) => ok && toast.success(`Mapa salvo. Ele já é a imagem de ${place.title}.`))
                        }}
                        close={() => setOpen(false)}
                    />
                </Suspense>
            )}
        </>
    )
}

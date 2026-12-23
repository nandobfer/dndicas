import { Zap } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import type { CampaignSoundState } from "../../hooks/useCampaignSound"
import { TrackList, UploadTrack } from "./CampaignTracks"

/** Efeitos pontuais: tocam uma vez, por cima da música e do ambiente. */
export function EffectsPad({ campaign, sound }: { campaign: Campaign; sound: CampaignSoundState }) {
    return (
        <>
            <UploadTrack campaign={campaign} only="efeito" />
            <TrackList
                campaign={campaign}
                sound={sound}
                filter={(track) => track.kind === "efeito"}
                empty={{ icon: Zap, title: "Nenhum efeito enviado", description: "Envie um trovão, um rugido ou uma porta rangendo." }}
                action={(track) => (
                    <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-label={`Disparar ${track.title}`}
                        onClick={() => void sound.command({ action: "effect", trackId: track.id })}
                    >
                        <Zap aria-hidden />
                        Disparar
                    </Button>
                )}
            />
        </>
    )
}

import { Video } from "lucide-react"
import { GlassCard, GlassCardTitle } from "@/components/ui/glass-card"
import { useCall } from "./CampaignCallProvider"
import { CallControls } from "./CallControls"
import { CallParticipant } from "./CallParticipant"
import { RecordingPanel } from '../recordings/RecordingPanel'
export function CampaignCall() {
    const c = useCall()
    return (
        <GlassCard animate={false} className="space-y-4 p-5">
            <GlassCardTitle className="flex items-center gap-2">
                <Video className="text-primary" />
                Voz e vídeo
            </GlassCardTitle>
            {!c.joined && (
                <p className="text-sm text-muted-foreground">Entre com microfone e câmera desligados. Você pode ativá-los quando quiser.</p>
            )}
            <CallControls />
            <RecordingPanel />
            {c.snapshot && (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {c.people.map((person) => (
                        <CallParticipant key={person.peer.identity} person={person} />
                    ))}
                </div>
            )}
        </GlassCard>
    )
}

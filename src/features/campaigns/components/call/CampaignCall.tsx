"use client"
import { useEffect, useRef } from "react"
import type { Track } from "livekit-client"
import { Mic, MicOff, Video, VideoOff, Phone, PhoneOff, Volume2 } from "lucide-react"
import { GlassCard, GlassCardTitle } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { useCampaignCall } from "../../hooks/useCampaignCall"
import type { Campaign } from "../../types"

function Media({ track, audio = false }: { track: Track; audio?: boolean }) {
    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const el = document.createElement(audio ? "audio" : "video")
        el.autoplay = true
        el.muted = !audio
        if (el instanceof HTMLVideoElement) el.playsInline = true
        el.className = "absolute inset-0 size-full object-cover"
        ref.current?.append(el)
        track.attach(el)
        return () => {
            track.detach(el)
            el.remove()
        }
    }, [track, audio])
    return <div ref={ref} />
}
export function CampaignCall({ campaign }: { campaign: Campaign }) {
    const c = useCampaignCall(campaign),
        me = c.snapshot?.peers.find((p) => p.local)
    return (
        <GlassCard className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <GlassCardTitle className="flex items-center gap-2">
                        <Video className="text-primary" /> Voz e vídeo
                    </GlassCardTitle>
                    <p role="status" className="mt-1 text-sm text-muted-foreground">
                        {c.joined ? c.status : "Entre com microfone e câmera desligados. Você pode ativá-los quando quiser."}
                    </p>
                </div>
                {!c.joined && (
                    <Button onClick={c.enter}>
                        <Phone />
                        {c.error ? "Tentar novamente" : "Entrar na chamada"}
                    </Button>
                )}
            </div>
            {c.snapshot && (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {c.snapshot.peers.map((p) => {
                        const m = p.local ? campaign.me : campaign.members.find((x) => x.id === c.names.get(p.identity))
                        if (!m) return null
                        return (
                            <div
                                key={p.identity}
                                className="relative grid aspect-video place-items-center overflow-hidden rounded-xl border bg-black/50"
                                style={{ borderColor: m.primaryColor }}
                            >
                                {p.video ? (
                                    <Media track={p.video} />
                                ) : (
                                    <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-16" />
                                )}
                                {p.audio && !p.local && <Media audio track={p.audio} />}
                                <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/90 p-3 pt-8 text-sm text-white">
                                    <span className="truncate">
                                        {m.name}
                                        {p.local ? " · Você" : ""}
                                        {m.role === "owner" ? " · Mestre" : ""}
                                    </span>
                                    {!p.mic && <MicOff className="size-4" aria-label="Microfone desligado" />}
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}
            {c.joined && (
                <div className="flex flex-wrap gap-2">
                    {me && (
                        <>
                            <Button variant="outline" disabled={c.busy} aria-pressed={me.mic} onClick={() => void c.toggle("microfone")}>
                                {me.mic ? <Mic /> : <MicOff />}
                                {me.mic ? "Desligar" : "Ligar"} microfone
                            </Button>
                            <Button variant="outline" disabled={c.busy} aria-pressed={!!me.video} onClick={() => void c.toggle("câmera")}>
                                {me.video ? <Video /> : <VideoOff />}
                                {me.video ? "Desligar" : "Ligar"} câmera
                            </Button>
                            {c.snapshot?.blocked && (
                                <Button onClick={() => void c.toggle("áudio")}>
                                    <Volume2 />
                                    Ouvir chamada
                                </Button>
                            )}
                        </>
                    )}
                    <Button variant="destructive" className="sm:ml-auto" onClick={c.leave}>
                        <PhoneOff />
                        Sair da chamada
                    </Button>
                </div>
            )}
            {c.error && (
                <p role="alert" className="text-sm text-destructive">
                    {c.error}
                </p>
            )}
        </GlassCard>
    )
}

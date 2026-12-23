import { useEffect, useState } from "react"
import { Headphones, Music2, Pause, Play, Repeat, RotateCw, Square, Trees, Volume2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Slider } from "@/components/ui/opex/slider"
import { clock, positionAt, settle } from "../../sound/playback"
import { kindLabels, type Channel, type ChannelView } from "../../sound/schema"
import type { Hearing } from "../../sound/engine"
import type { CampaignSoundState } from "../../hooks/useCampaignSound"
import { WindowSkeleton } from "../window"

const icons = { musica: Music2, ambiente: Trees }
const statusLabels = { tocando: "Tocando", pausado: "Pausado", parado: "Parado" }
const hearingLabels: Partial<Record<Hearing, string>> = {
    carregando: "Carregando neste aparelho…",
    bloqueado: "Bloqueado pelo navegador",
    falha: "Não foi possível tocar neste aparelho",
}

/** Relógio da mesa, a cada segundo, só para a posição e o fim da faixa. */
function useNow(offset: number) {
    const [now, set] = useState(() => Date.now() + offset)
    useEffect(() => {
        const timer = setInterval(() => set(Date.now() + offset), 1000)
        return () => clearInterval(timer)
    }, [offset])
    return now
}

export function ChannelControls({ name, sound, owner }: { name: Channel; sound: CampaignSoundState; owner: boolean }) {
    const now = useNow(sound.offset),
        label = kindLabels[name],
        Icon = icons[name],
        saved = sound.channels?.[name],
        hearing = sound.heard.channels[name]
    if (!saved) return <WindowSkeleton label={`Carregando ${label.toLowerCase()}…`} rows={1} className="h-16" />
    const view: ChannelView = settle(saved, Math.max(now, saved.startedAt ?? 0)),
        playing = view.status === "tocando",
        command = sound.command
    const title = !view.trackId ? "Nenhuma faixa" : (view.title ?? (owner ? "Faixa da campanha" : "Faixa escolhida pelo mestre"))
    const local = view.status === "parado" || sound.heard.elsewhere ? undefined : hearingLabels[hearing]
    return (
        <section
            aria-label={`Canal ${label}`}
            className={`grid gap-2 rounded-xl border px-3 py-2 transition-colors ${playing ? "border-primary/60 bg-primary/10" : "border-white/10 bg-white/5"}`}
        >
            <div className="flex items-start gap-2">
                <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-muted-foreground">{label}</p>
                    <p className="truncate font-semibold" title={title}>
                        {title}
                    </p>
                    <p className="text-xs text-muted-foreground" data-status={view.status}>
                        {statusLabels[view.status]}
                        {view.trackId && view.status !== "parado" && (
                            <span className="tabular-nums">
                                {" "}
                                · {clock(positionAt(view, now))} / {clock(view.durationMs)}
                            </span>
                        )}
                        {!owner && view.trackId && view.loop && " · em repetição"}
                    </p>
                </div>
                {owner && (
                    <div className="flex shrink-0 gap-1">
                        <Button
                            size="icon"
                            variant={playing ? "secondary" : "default"}
                            disabled={!view.trackId}
                            aria-label={`${playing ? "Pausar" : view.status === "pausado" ? "Retomar" : "Tocar"} ${label}`}
                            onClick={() => void command({ action: playing ? "pause" : "resume", channel: name })}
                        >
                            {playing ? <Pause /> : <Play />}
                        </Button>
                        <Button
                            size="icon"
                            variant="ghost"
                            disabled={view.status === "parado"}
                            aria-label={`Parar ${label}`}
                            onClick={() => void command({ action: "stop", channel: name })}
                        >
                            <Square />
                        </Button>
                        <Button
                            size="icon"
                            variant={view.loop ? "secondary" : "ghost"}
                            className={view.loop ? "text-primary" : undefined}
                            aria-label={`Repetir ${label}`}
                            aria-pressed={view.loop}
                            onClick={() => void command({ action: "loop", channel: name, loop: !view.loop })}
                        >
                            <Repeat />
                        </Button>
                    </div>
                )}
            </div>
            {local && (
                <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-amber-400">
                    {local}
                    {hearing === "falha" && (
                        <Button size="sm" variant="outline" onClick={() => sound.retry(name)}>
                            <RotateCw />
                            Tentar novamente
                        </Button>
                    )}
                    {hearing === "bloqueado" && (
                        <Button size="sm" onClick={sound.activate}>
                            <Headphones />
                            Ativar som
                        </Button>
                    )}
                </p>
            )}
            {owner && (
                <div className="flex items-center gap-3">
                    <Volume2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <Slider
                        value={view.volume}
                        min={0}
                        max={100}
                        aria-label={`Volume da mesa: ${label}`}
                        formatValue={(value) => `${value}% para todos`}
                        onChange={(volume) => void command({ action: "volume", channel: name, volume })}
                    />
                    <span className="w-10 text-right text-xs tabular-nums">{view.volume}%</span>
                </div>
            )}
        </section>
    )
}

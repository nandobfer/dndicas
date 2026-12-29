import { useEffect, useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Clapperboard, Pause, Play, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import {
    GlassDropdownMenu,
    GlassDropdownMenuCheckboxItem,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassDropdownMenuLabel,
    GlassDropdownMenuSeparator,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import type { MapVideoState } from "../../hooks/useMapPlayback"
import { settlePlayback } from "../../maps/playback"
import { useHeaderAlert } from "../../table/header-alerts"

const notes = {
    loading: "Carregando o vídeo. A imagem estática fica na tela até lá.",
    blocked: "Toque na mesa para o navegador liberar o vídeo.",
    failed: "O vídeo não abriu neste aparelho. Você está vendo a imagem estática.",
}
/** Sem repetição, o fim é inferido pela duração: o botão volta a "Reproduzir" sem ninguém avisar. */
function usePlaying(state: MapVideoState["state"]) {
    const [, tick] = useState(0)
    const { status, loop, startedAt, positionMs = 0, durationMs = 0, offset = 0 } = state ?? {}
    useEffect(() => {
        if (status !== "tocando" || loop || !startedAt) return
        const timer = setTimeout(() => tick((n) => n + 1), Math.max(0, startedAt + durationMs - positionMs - Date.now() - offset) + 50)
        return () => clearTimeout(timer)
    }, [status, loop, startedAt, positionMs, durationMs, offset])
    // eslint-disable-next-line react-hooks/purity -- O fim depende do relógio; o temporizador acima refaz a leitura.
    return !!state && settlePlayback(state, Date.now() + offset).status === "tocando"
}

/** `commands`: só o mestre controla a mesa. A imagem estática é escolha de cada aparelho. */
export function MapVideoControls({ playback, commands, className, label }: { playback: MapVideoState; commands: boolean; className?: string; label?: boolean }) {
    const { state, still, forced, spared, set, status, retry, command, busy, error } = playback,
        playing = usePlaying(state)
    const note = spared ? "Imagem estática por enquanto, para poupar a memória do aparelho." : forced ? "A qualidade gráfica Baixa usa a imagem estática." : still || status === "ready" ? undefined : notes[status]
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className={className} aria-label="Mapa em vídeo">
                    <Clapperboard className={!still && status === "failed" ? "text-amber-300" : undefined} />
                    {label && "Mapa em vídeo"}
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end" collisionPadding={8} className="w-64 bg-slate-950/90">
                <GlassDropdownMenuLabel>Mapa em vídeo</GlassDropdownMenuLabel>
                {commands && (
                    <>
                        <GlassDropdownMenuItem
                            className="min-h-11"
                            disabled={busy || !state}
                            onSelect={(e) => {
                                e.preventDefault()
                                void command({ action: playing ? "pause" : "play" })
                            }}
                        >
                            {playing ? <Pause /> : <Play />}
                            {playing ? "Pausar" : "Reproduzir"}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem
                            className="min-h-11"
                            disabled={busy || !state}
                            onSelect={(e) => {
                                e.preventDefault()
                                void command({ action: "restart" })
                            }}
                        >
                            <RotateCcw />
                            Voltar ao início
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuCheckboxItem
                            className="min-h-11"
                            checked={!!state?.loop}
                            disabled={busy || !state}
                            onSelect={(e) => e.preventDefault()}
                            onCheckedChange={(loop) => void command({ action: "loop", loop })}
                        >
                            Repetir
                        </GlassDropdownMenuCheckboxItem>
                        <GlassDropdownMenuSeparator />
                    </>
                )}
                <GlassDropdownMenuCheckboxItem
                    className="min-h-11"
                    checked={still}
                    disabled={forced}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={set}
                >
                    Imagem estática neste aparelho
                </GlassDropdownMenuCheckboxItem>
                {!still && status === "failed" && (
                    <GlassDropdownMenuItem className="min-h-11" onSelect={retry}>
                        <RotateCcw />
                        Tentar o vídeo de novo
                    </GlassDropdownMenuItem>
                )}
                {(error || note) && (
                    <p role={error ? "alert" : "status"} className="px-2 py-1.5 text-xs text-amber-300">
                        {error ?? note}
                    </p>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

/** Na mesa, que não tem barra de zoom, o botão fica no cabeçalho. A falha aparece no ícone, mesmo com a faixa recolhida. */
export function TableMapVideo({ playback, commands }: { playback: MapVideoState; commands: boolean }) {
    const [target, setTarget] = useState<HTMLElement | null>(null)
    useLayoutEffect(() => setTarget(document.getElementById("campaign-map-controls")), [])
    useHeaderAlert("map-video", !playback.still && playback.status === "failed" && "O mapa em vídeo não abriu neste aparelho")
    return target && createPortal(<MapVideoControls playback={playback} commands={commands} label />, target)
}

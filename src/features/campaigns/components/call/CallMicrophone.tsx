import { Mic, MicOff } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { shortcutLabel } from "@/features/desktop/shortcut"
import { useCall } from "./CampaignCallProvider"

/** Botão do microfone: liga e desliga ou, em push-to-talk, transmite enquanto estiver apertado. */
export function CallMicrophone({ compact = true, caption = false, className = "" }: { compact?: boolean; /** Texto curto sob o ícone, no dock. */ caption?: boolean; className?: string }) {
    const { me, hold, ptt, busy, devices, snapshot, toggle, opening, silenced, changeSilenced, shortcutState, audio } = useCall()
    if (!me) return null
    const disabled = busy || devices.pending || snapshot?.reconnecting
    const label = me.mic ? "Desligar microfone" : "Ligar microfone"
    if (ptt && silenced)
        return (
            <Button size="sm" className={className} variant={caption ? "ghost" : "outline"} aria-label="Tirar o microfone do mudo" title="Tirar o microfone do mudo" onClick={() => changeSilenced(false)}>
                <MicOff />
                {caption ? <span className="max-w-full truncate">Mudo</span> : "Microfone mudo"}
            </Button>
        )
    if (ptt)
        return (
            <Button
                size="sm"
                className={`touch-none select-none ${className}`}
                variant={me.mic ? "default" : "outline"}
                aria-label={caption ? "Segure para falar" : undefined}
                aria-busy={opening}
                title={shortcutState === "ready" ? `Em outros programas: ${shortcutLabel(audio.shortcut)}` : undefined}
                // Só a queda desativa: um botão desativado no meio da fala não avisa que foi solto.
                disabled={snapshot?.reconnecting}
                onPointerDown={(e) => {
                    if (e.button === 0) {
                        e.currentTarget.setPointerCapture(e.pointerId)
                        hold.press()
                    }
                }}
                // O toque longo do navegador abriria um menu no meio da fala.
                onContextMenu={(e) => e.preventDefault()}
                onLostPointerCapture={hold.release}
                onPointerUp={hold.release}
                onPointerCancel={hold.release}
                onKeyDown={(e) => {
                    if (!e.repeat && e.key === "Enter") hold.press()
                }}
                onKeyUp={(e) => {
                    if (e.key === "Enter") hold.release()
                }}
                onBlur={hold.release}
            >
                <Mic />
                {caption ? <span className="max-w-full truncate">Falar</span> : opening ? "Abrindo microfone…" : me.mic ? "Transmitindo" : "Segure para falar (M)"}
            </Button>
        )
    return (
        <Button
            size="sm"
            className={className}
            title={label}
            aria-label={label}
            variant={caption ? "ghost" : "outline"}
            disabled={disabled}
            aria-pressed={me.mic}
            onClick={() => void toggle("microfone")}
        >
            {me.mic ? <Mic /> : <MicOff />}
            {caption ? <span className="max-w-full truncate">Microfone</span> : !compact && label}
        </Button>
    )
}

import { useContext, useEffect, useState } from "react"
import { Phone, PhoneOff, Mic, MicOff, Video, VideoOff, Settings2, Headphones, PanelTopClose, PanelTopOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { CallContext, useCall } from "./CampaignCallProvider"
import { CallSettingsWindow } from "./CallSettingsWindow"

export function TableCallControls() {
    return useContext(CallContext) ? <CallControls compact /> : null
}
export function CallControls({ compact = false }: { compact?: boolean }) {
    const c = useCall(),
        [settings, open] = useState(false)
    const { me, hold, prefs } = c
    useEffect(() => hold.release, [hold.release])
    const disabled = c.busy || c.devices.pending || c.snapshot?.reconnecting
    const mic = me?.mic ? "Desligar microfone" : "Ligar microfone",
        camera = me?.video ? "Desligar câmera" : "Ligar câmera"
    const collapse = prefs.hidden ? "Mostrar vídeos" : "Recolher vídeos"
    return (
        <div className="flex max-w-full flex-wrap items-center gap-1">
            {!c.joined ? (
                <Button size="sm" onClick={c.enter}>
                    <Phone />
                    {c.error ? "Tentar novamente" : "Entrar na chamada"}
                </Button>
            ) : (
                <>
                    {(!compact || !me || c.snapshot?.reconnecting) && (
                        <span role="status" className="mr-2 text-sm text-muted-foreground">
                            {c.status}
                        </span>
                    )}
                    {me && (
                        <>
                            {c.ptt ? (
                                <Button
                                    size="sm"
                                    className="touch-none select-none"
                                    variant={me.mic ? "default" : "outline"}
                                    disabled={disabled}
                                    onPointerDown={(e) => {
                                        if (e.button === 0) {
                                            e.currentTarget.setPointerCapture(e.pointerId)
                                            hold.press()
                                        }
                                    }}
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
                                    Segure para falar (M)
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    title={mic}
                                    aria-label={mic}
                                    variant="outline"
                                    disabled={disabled}
                                    aria-pressed={me.mic}
                                    onClick={() => void c.toggle("microfone")}
                                >
                                    {me.mic ? <Mic /> : <MicOff />}
                                    {!compact && mic}
                                </Button>
                            )}
                            <Button
                                size="sm"
                                title={camera}
                                aria-label={camera}
                                variant="outline"
                                disabled={disabled || c.only}
                                aria-pressed={!!me.video}
                                onClick={() => void c.toggle("câmera")}
                            >
                                {me.video ? <Video /> : <VideoOff />}
                                {!compact && camera}
                            </Button>
                            {compact && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    aria-label={collapse}
                                    title={collapse}
                                    onClick={() => c.set({ ...prefs, hidden: !prefs.hidden })}
                                >
                                    {prefs.hidden ? <PanelTopOpen /> : <PanelTopClose />}
                                </Button>
                            )}
                            <Button
                                size="sm"
                                variant="outline"
                                title="Configurar chamada"
                                aria-label="Configurar chamada"
                                onClick={() => open(true)}
                            >
                                <Settings2 />
                                {!compact && "Configurar chamada"}
                            </Button>
                            {c.snapshot?.blocked && (
                                <Button size="sm" onClick={() => void c.toggle("áudio")}>
                                    <Headphones />
                                    Ouvir chamada
                                </Button>
                            )}
                            {settings && <CallSettingsWindow close={() => open(false)} table={compact} />}
                        </>
                    )}
                    <Button
                        variant="destructive"
                        size="sm"
                        title="Sair da chamada"
                        aria-label="Sair da chamada"
                        onClick={() => {
                            open(false)
                            c.leave()
                        }}
                    >
                        <PhoneOff />
                        {!compact && "Sair da chamada"}
                    </Button>
                </>
            )}
            {c.error && (!settings || !me) && (
                <p role="alert" className="max-w-xs text-xs text-destructive">
                    {c.error}
                </p>
            )}
        </div>
    )
}

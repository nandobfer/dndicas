import { useContext, useEffect, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { Phone, PhoneOff, Video, VideoOff, Settings2, Headphones, MonitorUp, MonitorX, PanelTopClose, PanelTopOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { canShareScreen } from "@/features/livekit/client/screen-share"
import { CallContext, useCall } from "./CampaignCallProvider"
import { closeDock } from "../../table/dock"
import { CallMicrophone } from "./CallMicrophone"
import { CallSettingsWindow } from "./CallSettingsWindow"

export function TableCallControls() {
    return useContext(CallContext) ? <CallControls compact /> : null
}
export function CallControls({ compact = false }: { compact?: boolean }) {
    const c = useCall(),
        [settings, open] = useState(false),
        [attention, call] = useState(0)
    const { me, hold, prefs } = c
    useEffect(() => hold.release, [hold.release])
    const disabled = c.busy || c.devices.pending || c.snapshot?.reconnecting
    const camera = me?.video ? "Desligar câmera" : "Ligar câmera"
    const screen = me?.screen ? "Parar compartilhamento" : "Compartilhar tela"
    const collapse = prefs.hidden ? "Mostrar vídeos" : "Ocultar vídeos"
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
                            <CallMicrophone compact={compact} />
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
                            {(me.screen || canShareScreen()) && (
                                <Button
                                    size="sm"
                                    title={screen}
                                    aria-label={screen}
                                    variant={me.screen ? "default" : "outline"}
                                    disabled={(c.busy && !me.screen) || c.sharing || c.snapshot?.reconnecting || c.only}
                                    onClick={() => void c.changeSharing()}
                                >
                                    {me.screen ? <MonitorX /> : <MonitorUp />}
                                    {!compact && screen}
                                </Button>
                            )}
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
                                aria-haspopup="dialog"
                                aria-expanded={settings}
                                onClick={() => {
                                    open(true)
                                    call((count) => count + 1)
                                    closeDock("call")
                                }}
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
                            <AnimatePresence>
                                {settings && <CallSettingsWindow key="settings" attention={attention} close={() => open(false)} table={compact} />}
                            </AnimatePresence>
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
                <p role="alert" className="max-w-xs text-xs text-red-300">
                    {c.error}
                </p>
            )}
        </div>
    )
}

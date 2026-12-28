import { useContext, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { FolderUp, Headphones, Library, Volume2, VolumeX, X, Zap } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { useHeaderAlert } from "../../table/header-alerts"
import type { Campaign } from "../../types"
import type { TableSession } from "../../table/realtime/session"
import { channels } from "../../sound/schema"
import { useCampaignSound, type CampaignSoundState } from "../../hooks/useCampaignSound"
import { CallContext } from "../call/CampaignCallProvider"
import { PreparationWindow } from "../table/PreparationWindow"
import { WindowError, WindowTabs, WindowTop } from "../window"
import { ChannelControls } from "./ChannelControls"
import { LibraryBrowser } from "./LibraryBrowser"
import { CampaignTracks } from "./CampaignTracks"
import { EffectsPad } from "./EffectsPad"
import { PersonalVolume } from "./PersonalVolume"

/** Motor e botão do som. O motor vive aqui, na mesa: fechar ou minimizar a janela não interrompe nada. */
export function CampaignSound({ campaign, room, paused }: { campaign: Campaign; room?: TableSession | null; paused: boolean }) {
    const call = useContext(CallContext)
    // Só quem é ouvido abaixa o som: a própria voz e quem está mudo para você não contam.
    const speaking = !!call?.people.some(({ peer, member }) => !peer.local && peer.speaking && (call.prefs.volume[member.id] ?? 100) > 0)
    const sound = useCampaignSound(campaign, room, paused, speaking)
    const [open, show] = useState(false),
        [attention, notice] = useState(0)
    const { blocked, elsewhere } = sound.heard,
        failed = channels.some((name) => sound.heard.channels[name] === "falha"),
        playing = channels.some((name) => sound.heard.channels[name] === "tocando")
    useHeaderAlert("sound", blocked ? "O navegador bloqueou o som da mesa" : failed ? "Uma faixa de som não tocou" : null)
    return (
        <>
            <Button
                size="sm"
                variant="ghost"
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={failed ? "Som: uma faixa não tocou" : "Som"}
                onClick={() => {
                    show(true)
                    notice((count) => count + 1)
                }}
            >
                {blocked || elsewhere ? <VolumeX className="text-amber-400" /> : <Volume2 className={playing ? "text-primary" : undefined} />}
                Som{failed ? " •" : ""}
            </Button>
            {blocked && (
                <Button size="sm" onClick={sound.activate}>
                    <Headphones />
                    Ativar som
                </Button>
            )}
            <AnimatePresence>
                {open && (
                    <PreparationWindow key="sound" compact title="Som da mesa" attention={attention} close={() => show(false)}>
                        <SoundPanel campaign={campaign} sound={sound} />
                    </PreparationWindow>
                )}
            </AnimatePresence>
        </>
    )
}

export function SoundPanel({ campaign, sound }: { campaign: Campaign; sound: CampaignSoundState }) {
    const owner = campaign.me.role === "owner"
    const [tab, setTab] = useState<"acervo" | "campanha" | "efeitos">("acervo")
    const table = (
        <section aria-label={owner ? "Volume da mesa" : "Tocando na mesa"} className="space-y-2">
            <h3 className="text-sm font-semibold">{owner ? "Volume da mesa · todos ouvem" : "Tocando na mesa"}</h3>
            {channels.map((name) => (
                <ChannelControls key={name} name={name} sound={sound} owner={owner} />
            ))}
        </section>
    )
    return (
        <div className="@container flex min-w-0 flex-col gap-3">
            {/* O mestre percorre o acervo com os dois canais à mão; em telas baixas eles rolam junto para sobrar lista. */}
            {owner ? <WindowTop className="[@media(max-height:639px)]:static">{table}</WindowTop> : table}
            {sound.heard.elsewhere && (
                <p role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs">
                    <VolumeX className="size-4 shrink-0 text-amber-400" aria-hidden />
                    <span className="mr-auto min-w-0">O som desta mesa está tocando em outra aba.</span>
                    <Button type="button" size="sm" onClick={sound.takeTab}>
                        Ouvir nesta aba
                    </Button>
                </p>
            )}
            {sound.error && (
                <div className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                        <WindowError>{sound.error}</WindowError>
                    </div>
                    <Button type="button" size="icon" variant="ghost" aria-label="Fechar aviso" onClick={sound.dismiss}>
                        <X aria-hidden />
                    </Button>
                </div>
            )}
            <PersonalVolume value={sound.personal} change={sound.adjust} folded={owner} />
            {owner && (
                <WindowTabs
                    label="Biblioteca de som"
                    active={tab}
                    onSelect={setTab}
                    tabs={[
                        { id: "acervo", label: "Acervo", Icon: Library, content: <LibraryBrowser sound={sound} /> },
                        { id: "campanha", label: "Da campanha", Icon: FolderUp, content: <CampaignTracks campaign={campaign} sound={sound} /> },
                        { id: "efeitos", label: "Efeitos", Icon: Zap, content: <EffectsPad campaign={campaign} sound={sound} /> },
                    ]}
                />
            )}
        </div>
    )
}

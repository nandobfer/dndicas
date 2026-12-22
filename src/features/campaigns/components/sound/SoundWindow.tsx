import { useContext, useState } from "react"
import { Headphones, Volume2, VolumeX, X } from "lucide-react"
import { cn } from "@/core/utils"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import type { Campaign } from "../../types"
import type { TableSession } from "../../table/realtime/session"
import { channels } from "../../sound/schema"
import { useCampaignSound, type CampaignSoundState } from "../../hooks/useCampaignSound"
import { CallContext } from "../call/CampaignCallProvider"
import { PreparationWindow } from "../table/PreparationWindow"
import { ChannelControls } from "./ChannelControls"
import { LibraryBrowser } from "./LibraryBrowser"
import { CampaignTracks } from "./CampaignTracks"
import { EffectsPad } from "./EffectsPad"
import { PersonalVolume } from "./PersonalVolume"

const tabs = [
    { value: "acervo", label: "Acervo" },
    { value: "campanha", label: "Da campanha" },
    { value: "efeitos", label: "Efeitos" },
] as const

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
            {open && (
                <PreparationWindow compact title="Som da mesa" attention={attention} close={() => show(false)}>
                    <SoundPanel campaign={campaign} sound={sound} />
                </PreparationWindow>
            )}
        </>
    )
}

export function SoundPanel({ campaign, sound }: { campaign: Campaign; sound: CampaignSoundState }) {
    const owner = campaign.me.role === "owner"
    const [tab, setTab] = useState<(typeof tabs)[number]["value"]>("acervo")
    return (
        <div className="grid gap-3 p-3">
            {sound.heard.elsewhere && (
                <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 p-2 text-sm">
                    O som desta mesa está tocando em outra aba.
                    <Button size="sm" onClick={sound.takeTab}>
                        Ouvir nesta aba
                    </Button>
                </p>
            )}
            {sound.error && (
                <p role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/50 p-2 text-sm">
                    <span className="flex-1">{sound.error}</span>
                    <Button size="icon" variant="ghost" aria-label="Fechar aviso" onClick={sound.dismiss}>
                        <X />
                    </Button>
                </p>
            )}
            {/* O mestre percorre o acervo com os dois canais à mão; em telas baixas eles rolam junto para sobrar lista. */}
            <section
                aria-label={owner ? "Volume da mesa" : "Tocando na mesa"}
                className={cn(
                    "grid gap-2",
                    owner && "z-10 -mx-3 rounded-b-xl bg-background px-3 py-2 [@media(min-height:640px)]:sticky [@media(min-height:640px)]:-top-4",
                )}
            >
                <h3 className="text-sm font-semibold">{owner ? "Volume da mesa · todos ouvem" : "Tocando na mesa"}</h3>
                {channels.map((name) => (
                    <ChannelControls key={name} name={name} sound={sound} owner={owner} />
                ))}
            </section>
            <PersonalVolume value={sound.personal} change={sound.adjust} folded={owner} />
            {owner && (
                <>
                    <OptionTabs aria-label="Biblioteca de som" options={tabs} value={tab} onChange={setTab} />
                    {tab === "acervo" && <LibraryBrowser sound={sound} />}
                    {tab === "campanha" && <CampaignTracks campaign={campaign} sound={sound} />}
                    {tab === "efeitos" && <EffectsPad campaign={campaign} sound={sound} />}
                </>
            )}
        </div>
    )
}

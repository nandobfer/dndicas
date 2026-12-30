import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, ArrowUpToLine, AudioLines, Crown, Ellipsis, MicOff, MonitorUp, Volume2, VolumeX } from "lucide-react"
import type { Track } from "livekit-client"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { SliderField, TableWindow } from "../window"
import { arrangeOrder, moveInOrder } from "../../call/layout"
import { useCall, type Person } from "./CampaignCallProvider"
function Video({ track, whole }: { track: Track; /** Sem cortar as bordas, para ler o que está na tela. */ whole?: boolean }) {
    const ref = useRef<HTMLVideoElement>(null)
    useLayoutEffect(() => {
        const el = ref.current!
        track.attach(el)
        return () => {
            track.detach(el)
        }
    }, [track])
    return <video muted autoPlay playsInline ref={ref} className={`absolute inset-0 size-full ${whole ? "object-contain" : "object-cover"}`} />
}
export function ParticipantMenu({ person: { peer, member }, table }: { person: Person; table: boolean }) {
    const { prefs, set, campaign, mute, people } = useCall(),
        id = member.id
    const [watching, watch] = useState(false)
    const screen = peer.local ? undefined : peer.screen
    const volume = prefs.volume[id] ?? 100
    const ids = people.map((p) => p.member.id),
        place = arrangeOrder(ids, prefs.order).indexOf(id)
    const move = (index: number) => set({ ...prefs, hidden: false, order: moveInOrder(ids, prefs.order, id, index) })
    const adjust = (v: number) => set({ ...prefs, volume: { ...prefs.volume, [id]: v } })
    return (
        <>
            {watching && screen && (
                <TableWindow title={`Tela de ${member.name}`} size="screen" close={() => watch(false)}>
                    <div className="relative min-h-40 flex-1">
                        <Video track={screen} whole />
                    </div>
                </TableWindow>
            )}
            <Popover>
                <PopoverTrigger asChild>
                    <Button variant="ghost" size="sm" className="size-7 shrink-0 p-0" aria-label={`Opções de ${member.name}`}>
                        <Ellipsis />
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="grid max-h-[var(--radix-popover-content-available-height)] w-64 gap-3 overflow-y-auto text-sm" collisionPadding={8}>
                    <div className="flex min-w-0 items-center gap-2">
                        <StaticMemberAvatar name={member.name} color={member.primaryColor} imageUrl={member.avatarUrl} className="size-7" />
                        <strong className="truncate" title={member.name}>
                            {member.name}
                        </strong>
                    </div>
                    {screen && (
                        <Button type="button" size="sm" onClick={() => watch(true)}>
                            <MonitorUp aria-hidden />
                            Ver tela compartilhada
                        </Button>
                    )}
                    {!peer.local && (
                        <>
                            <SliderField
                                label="Volume só para mim"
                                name={`Volume de ${member.name}`}
                                value={volume}
                                max={100}
                                step={1}
                                format={(v) => `${v}%`}
                                set={adjust}
                            />
                            <Button type="button" size="sm" variant="outline" onClick={() => adjust(volume ? 0 : 100)}>
                                {volume ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
                                {volume ? "Silenciar para mim" : "Voltar a ouvir"}
                            </Button>
                            {campaign.me.role === "owner" && member.role === "player" && (
                                <Button type="button" size="sm" variant="destructive" disabled={!peer.mic} onClick={() => void mute(id)}>
                                    <MicOff aria-hidden />
                                    Silenciar microfone
                                </Button>
                            )}
                        </>
                    )}
                    {table && (
                        <div role="group" aria-label={`Ordem de ${member.name}`} className="grid gap-1">
                            {(
                                [
                                    ["Mover para o início", ArrowUpToLine, 0, place < 1],
                                    ["Mover para antes", ArrowUp, place - 1, place < 1],
                                    ["Mover para depois", ArrowDown, place + 1, place >= ids.length - 1],
                                ] as const
                            ).map(([label, Icon, index, disabled]) => (
                                <Button key={label} type="button" size="sm" variant="outline" disabled={disabled} onClick={() => move(index)}>
                                    <Icon aria-hidden />
                                    {label}
                                </Button>
                            ))}
                        </div>
                    )}
                </PopoverContent>
            </Popover>
        </>
    )
}
export function CallParticipant({ person, small, children }: { person: Person; small?: boolean; children?: ReactNode }) {
    const { peer, member } = person
    const screen = peer.local ? undefined : peer.screen,
        picture = screen ?? peer.video
    return (
        <GlassCard
            animate={false}
            className={`overflow-hidden border-2 bg-slate-950/85 text-white backdrop-blur-lg ${children ? "size-full" : "aspect-video"} ${peer.speaking ? "ring-2 ring-emerald-400 ring-offset-1 ring-offset-black" : ""}`}
            style={{ borderColor: member.primaryColor }}
        >
            <div className={small ? "absolute left-1 top-1" : "absolute inset-0 grid place-items-center"}>
                {!small && picture ? (
                    <Video track={picture} whole={!!screen} />
                ) : (
                    <StaticMemberAvatar
                        name={member.name}
                        color={member.primaryColor}
                        imageUrl={member.avatarUrl}
                        className={small ? "size-6" : children ? "size-10" : "size-16"}
                    />
                )}
            </div>
            <div
                className={`absolute inset-x-0 bottom-0 flex items-center gap-1 px-1 text-xs ${small ? "h-full pl-8 [&>button]:ml-7 [html[data-table-large]_&>button]:ml-11" : "bg-gradient-to-t from-black/95 pt-4 pb-1"}`}
            >
                {children && member.role === "owner" && <Crown aria-label="Mestre" className="size-3 shrink-0 text-amber-300" />}
                <span
                    className="min-w-0 flex-1 truncate"
                    title={`${member.name}${peer.local ? " · Você" : ""}${member.role === "owner" ? " · Mestre" : ""}`}
                >
                    {member.name}
                    {peer.local ? " · Você" : ""}
                    {!children && member.role === "owner" ? " · Mestre" : ""}
                </span>
                {peer.speaking && <AudioLines className="size-4 shrink-0 text-emerald-300" aria-label="Falando" />}
                {peer.screen && <MonitorUp className="size-3 shrink-0" aria-label="Compartilhando a tela" />}
                {!peer.mic && <MicOff className="size-3 shrink-0" aria-label="Microfone desligado" />}
                {(children || !peer.local) && <ParticipantMenu person={person} table={!!children} />}
            </div>
            {children}
        </GlassCard>
    )
}

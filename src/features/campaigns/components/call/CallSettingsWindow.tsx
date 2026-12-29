import { LayoutGrid, Radio, SlidersHorizontal, Users } from "lucide-react"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/core/ui/label"
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/core/ui/select"
import { labels } from "../../hooks/useCallDevices"
import { SwitchRow, TableWindow, WindowError, WindowSection } from "../window"
import { resetLayout } from "../../call/preferences"
import { useCall } from "./CampaignCallProvider"
import { ParticipantMenu } from "./CallParticipant"
import { CallShortcutField } from "./CallShortcutField"

export function CallSettingsWindow({ close, table, attention }: { close: () => void; table: boolean; attention?: number }) {
    const c = useCall(),
        d = c.devices,
        disabled = c.busy || d.pending || c.snapshot?.reconnecting
    return (
        <TableWindow title="Configurações da chamada" size="call" attention={attention} close={close}>
            <WindowError>{c.error}</WindowError>
            <WindowSection title="Dispositivos" Icon={SlidersHorizontal}>
                {(["audioinput", "videoinput", "audiooutput"] as const).map((kind) => {
                    const options = d.devices.filter((x) => x.kind === kind)
                    if (kind === "audiooutput" && !d.outputSelection)
                        return (
                            <p key={kind} className="text-xs text-muted-foreground">
                                Este navegador usa a saída de áudio do sistema.
                            </p>
                        )
                    return (
                        <div className="min-w-0 space-y-1" key={kind}>
                            <Label aria-hidden className="text-xs font-semibold">
                                {labels[kind]}
                            </Label>
                            <Select
                                disabled={disabled || !options.length}
                                value={d.selected(kind) || ""}
                                onValueChange={(device) => void d.select(kind, device)}
                            >
                                <SelectTrigger aria-label={labels[kind]}>
                                    <SelectValue placeholder={options.length ? "Padrão do sistema" : "Sem dispositivo autorizado"} />
                                </SelectTrigger>
                                <SelectContent>
                                    {options.map((o, i) => (
                                        <SelectItem key={o.deviceId} value={o.deviceId}>
                                            {o.label || `${labels[kind]} ${i + 1}`}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {d.away(kind) && (
                                <p className="text-xs text-muted-foreground">O aparelho escolhido está desconectado. Ele volta a ser usado quando reconectar.</p>
                            )}
                        </div>
                    )
                })}
            </WindowSection>
            <WindowSection title="Como participar" Icon={Radio}>
                <SwitchRow label="Somente áudio" value={c.only} disabled={disabled} set={() => void c.changeOnly()} />
                <SwitchRow
                    label="Push-to-talk"
                    hint="Segure M para falar."
                    value={c.ptt}
                    disabled={disabled}
                    set={c.changePtt}
                />
                {c.ptt && c.native && (
                    <>
                        <SwitchRow label="Usar atalho global" hint="Fale com outro programa em uso." value={c.audio.global} set={(global) => c.setAudio({ global })} />
                        {c.audio.global && <CallShortcutField />}
                    </>
                )}
                <SwitchRow label="Silenciar microfone" hint="Nenhum atalho fala enquanto estiver ligado." value={c.silenced} disabled={disabled} set={c.changeSilenced} />
                {c.native && (
                    <SwitchRow
                        label="Continuar ouvindo em segundo plano"
                        hint="Desligado, a chamada fica muda para você com outro programa em uso. O microfone não muda."
                        value={c.audio.background}
                        set={(background) => c.setAudio({ background })}
                    />
                )}
            </WindowSection>
            {!!c.people.length && (
                <WindowSection
                    title="Participantes"
                    Icon={Users}
                    aside={
                        table && (
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => c.set(resetLayout(c.prefs))}
                            >
                                <LayoutGrid aria-hidden />
                                Reorganizar vídeos
                            </Button>
                        )
                    }
                >
                    <ul className="space-y-1">
                        {c.people.map((person) => {
                            const { member, peer } = person
                            return (
                                <li className="flex min-w-0 items-center gap-2" key={member.id}>
                                    <StaticMemberAvatar
                                        name={member.name}
                                        color={member.primaryColor}
                                        imageUrl={member.avatarUrl}
                                        className="size-7 shrink-0"
                                    />
                                    <span className="mr-auto min-w-0 truncate" title={member.name}>
                                        {member.name}
                                        {peer.local && " · Você"}
                                    </span>
                                    {(table || !peer.local) && <ParticipantMenu person={person} table={table} />}
                                </li>
                            )
                        })}
                    </ul>
                </WindowSection>
            )}
        </TableWindow>
    )
}

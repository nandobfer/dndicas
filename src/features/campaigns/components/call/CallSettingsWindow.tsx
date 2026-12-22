import { createPortal } from "react-dom"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/core/ui/select"
import { Checkbox } from "@/core/ui/checkbox"
import { useCompactWindows } from "../../hooks/useTableShell"
import { labels } from "../../hooks/useCallDevices"
import { useCall } from "./CampaignCallProvider"
import { ParticipantMenu } from "./CallParticipant"
const initial = { x: 28, y: 0 }
export function CallSettingsWindow({ close, table }: { close: () => void; table: boolean }) {
    const c = useCall(),
        d = c.devices,
        disabled = c.busy || d.pending || c.snapshot?.reconnecting
    const docked = useCompactWindows()
    return createPortal(
        <div data-touch-targets className={`pointer-events-none fixed inset-0 z-[48] ${docked ? "safe-window-layer" : ""}`}>
            <GlassWindow
                docked={docked}
                id="call-settings"
                title="Configurações da chamada"
                onClose={close}
                onMinimize={close}
                onFocus={() => {}}
                zIndex={1}
                initialPosition={initial}
                initialSize={{ width: "min(410px,94vw)", height: "min(580px,80dvh)" }}
                minSize={{ width: 300, height: 260 }}
            >
                <div
                    role="dialog"
                    aria-label="Configurações da chamada"
                    className="space-y-4 overflow-auto rounded-xl bg-background/85 p-4 text-sm"
                >
                    {(["audioinput", "videoinput", "audiooutput"] as const).map((kind) => {
                        const options = d.devices.filter((x) => x.kind === kind)
                        if (kind === "audiooutput" && !d.outputSelection)
                            return <p key={kind}>Este navegador usa a saída de áudio do sistema.</p>
                        return (
                            <div className="space-y-1" key={kind}>
                                {labels[kind]}
                                <Select
                                    disabled={disabled || !options.length}
                                    value={d.selected(kind) || ""}
                                    onValueChange={(id) => void d.select(kind, id)}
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
                            </div>
                        )
                    })}
                    <label className="flex items-center gap-2">
                        <Checkbox disabled={disabled} checked={c.only} onCheckedChange={() => void c.changeOnly()} />
                        Somente áudio
                    </label>
                    <label className="flex items-center gap-2">
                        <Checkbox disabled={disabled} checked={c.ptt} onCheckedChange={c.changePtt} />
                        Push-to-talk · segure M para falar
                    </label>
                    {table && (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => c.set({ ...c.prefs, order: [], positions: {}, hidden: false, small: {} })}
                        >
                            Reorganizar vídeos
                        </Button>
                    )}
                    {c.people.map((person) => (
                        <div className="flex items-center justify-between gap-2" key={person.member.id}>
                            <span className="truncate">{person.member.name}</span>
                            {(table || !person.peer.local) && <ParticipantMenu person={person} table={table} />}
                        </div>
                    ))}
                    {c.error && <p role="alert">{c.error}</p>}
                </div>
            </GlassWindow>
        </div>,
        document.body,
    )
}

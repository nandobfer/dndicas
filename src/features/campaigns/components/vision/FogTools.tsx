import { useState } from "react"
import { createPortal } from "react-dom"
import { CloudFog } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useCampaignExploration, type FogProps } from "../../hooks/useCampaignExploration"
import type { FogShape } from "../../exploration/schema"
import { ResetExplorationDialog } from "./ResetExplorationDialog"

export function FogTools(props: FogProps) {
    const { room, board } = props,
        ambient = board.vision?.ambient
    const { touch } = useTableLayout()
    const [open, show] = useState(false),
        [kind, choose] = useState<FogShape["kind"]>("brush"),
        [hide, setHide] = useState(false),
        [radius, size] = useState(40)
    const players = room.campaign.members.filter((m) => m.role === "player").map((m) => ({ id: m.id, name: m.name }))
    const [player, setPlayer] = useState("players"),
        [scope, setScope] = useState("shared"),
        [confirm, ask] = useState(false)
    const target = ambient?.shared ? "shared" : player
    const { pending, finish, reset } = useCampaignExploration(props, open && !!ambient?.manualFog && !confirm, target, kind, radius, hide)
    if (!ambient?.manualFog && !ambient?.persistent) return null
    const scopes = [...players, { id: "shared", name: "Grupo compartilhado" }, { id: "all", name: "Todas as perspectivas da cena" }]
    function selector(label: string, value: string, set: (v: string) => void, options: typeof players) {
        return (
            <Select value={value} onValueChange={set}>
                <SelectTrigger aria-label={label}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                            {o.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        )
    }
    return (
        <>
            <Button
                size="sm"
                variant={open ? "default" : "ghost"}
                aria-label="Névoa de guerra"
                title="Névoa de guerra"
                aria-pressed={open}
                onClick={() => {
                    props.control.cancel()
                    show(!open)
                    setScope(target === "players" ? (players[0]?.id ?? "shared") : target)
                }}
            >
                <CloudFog />
            </Button>
            {open &&
                createPortal(
                    <section
                        aria-label="Editar névoa"
                        data-table-tool-panel
                        className="fixed left-16 top-16 z-[1000] max-h-[calc(100dvh-6rem)] w-[min(22rem,calc(100vw-5rem))] space-y-3 overflow-auto rounded-2xl border border-white/20 bg-background/95 p-4 text-sm text-foreground shadow-xl backdrop-blur-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between">
                            <strong>Névoa de guerra</strong>
                            <Button size="sm" variant="ghost" onClick={() => show(false)}>
                                Fechar
                            </Button>
                        </div>
                        {ambient.manualFog && (
                            <>
                                {ambient.shared ? (
                                    <p>Grupo compartilhado</p>
                                ) : (
                                    selector("Editar lembranças de", player, setPlayer, [
                                        ...players,
                                        { id: "players", name: "Todos os jogadores" },
                                    ])
                                )}
                                <OptionTabs
                                    aria-label="Ação"
                                    size="sm"
                                    value={hide ? "hide" : "reveal"}
                                    options={[
                                        { label: "Revelar área", value: "reveal" },
                                        { label: "Ocultar área", value: "hide" },
                                    ]}
                                    onChange={(v) => setHide(v === "hide")}
                                />
                                <OptionTabs<FogShape["kind"]>
                                    aria-label="Formato"
                                    size="sm"
                                    value={kind}
                                    options={[
                                        { label: "Pincel", value: "brush" },
                                        { label: "Retângulo", value: "rect" },
                                        { label: "Polígono", value: "polygon" },
                                    ]}
                                    onChange={choose}
                                />
                                {kind === "brush" && (
                                    <label className="flex gap-2">
                                        Raio: {radius}px
                                        <input type="range" min={2} max={256} value={radius} onChange={(e) => size(+e.target.value)} />
                                    </label>
                                )}
                                {kind === "polygon" && <Button onClick={finish}>Concluir polígono</Button>}
                                <p className="text-xs text-muted-foreground">
                                    {touch ? "Dois dedos movem o mapa." : "Esc cancela. Arraste com espaço para mover o mapa."} A visão atual prevalece.
                                </p>
                            </>
                        )}
                        <p className="border-t pt-3">Reiniciar para</p>
                        {selector("Reiniciar para", scope, setScope, scopes)}
                        <Button variant="outline" disabled={pending} onClick={() => ask(true)}>
                            Reiniciar exploração
                        </Button>
                    </section>,
                    document.body,
                )}
            {confirm && (
                <ResetExplorationDialog
                    scene={props.map.name ?? "Cena publicada"}
                    target={scopes.find((s) => s.id === scope)?.name ?? ""}
                    close={() => ask(false)}
                    confirm={() => void reset(scope)}
                />
            )}
        </>
    )
}

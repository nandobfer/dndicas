import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence } from "framer-motion"
import { Brush, CloudFog, Eye, EyeOff, Hexagon, Loader2, RotateCcw, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useCampaignExploration, type FogProps } from "../../hooks/useCampaignExploration"
import type { FogShape } from "../../exploration/schema"
import type { ToolMode } from "../../tools/shortcuts"
import { IconOptions, SliderField, ToolPanel, WindowSection } from "../window"
import { ResetExplorationDialog } from "./ResetExplorationDialog"

type Props = FogProps & {
    host: HTMLElement | null
    open: boolean
    show: (open: boolean) => void
    /** Ferramenta em uso no mapa: trocar de ferramenta fecha o painel. */
    mode: ToolMode
    /** Falso com o editor de paredes aberto: o botão sai da barra e o painel fecha. */
    available: boolean
}
export function FogTools({ host, open, show, mode, available, ...props }: Props) {
    const { room, board } = props,
        ambient = board.vision?.ambient,
        usable = available && !!(ambient?.manualFog || ambient?.persistent)
    const { touch } = useTableLayout()
    const button = useRef<HTMLButtonElement>(null)
    const [kind, choose] = useState<FogShape["kind"]>("brush"),
        [hide, setHide] = useState(false),
        [radius, size] = useState(40)
    const players = room.campaign.members.filter((m) => m.role === "player").map((m) => ({ id: m.id, name: m.name }))
    const [player, setPlayer] = useState("players"),
        [scope, setScope] = useState("shared"),
        [confirm, ask] = useState(false)
    const target = ambient?.shared ? "shared" : player
    const { pending, finish, reset } = useCampaignExploration(props, open && usable && !!ambient?.manualFog && !confirm, target, kind, radius, hide)
    const latest = useRef(show)
    useEffect(() => {
        latest.current = show
    })
    useEffect(() => () => latest.current(false), [usable, mode])
    const scopes = [...players, { id: "shared", name: "Grupo compartilhado" }, { id: "all", name: "Todas as perspectivas da cena" }]
    function selector(label: string, value: string, set: (v: string) => void, options: typeof players) {
        return (
            <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{label}</Label>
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
            </div>
        )
    }
    return (
        <>
            {usable && (
                <Button
                    ref={button}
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
            )}
            {host &&
                createPortal(
                    <AnimatePresence>
                        {open && usable && (
                            <ToolPanel
                                key="fog"
                                title="Névoa de guerra"
                                label="Editar névoa"
                                Icon={CloudFog}
                                dock="tool"
                                close={() => {
                                    show(false)
                                    button.current?.focus()
                                }}
                            >
                                {ambient?.manualFog && (
                                    <WindowSection
                                        title="Edição manual"
                                        Icon={Brush}
                                        aside={
                                            pending && (
                                                <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
                                                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                                                    Salvando…
                                                </span>
                                            )
                                        }
                                    >
                                        {ambient.shared ? (
                                            <p className="text-xs text-muted-foreground">A visão é compartilhada: a edição vale para o grupo todo.</p>
                                        ) : (
                                            selector("Editar lembranças de", player, setPlayer, [
                                                ...players,
                                                { id: "players", name: "Todos os jogadores" },
                                            ])
                                        )}
                                        <IconOptions
                                            label="Ação"
                                            value={hide ? "hide" : "reveal"}
                                            options={[
                                                { label: "Revelar área", value: "reveal", Icon: Eye },
                                                { label: "Ocultar área", value: "hide", Icon: EyeOff },
                                            ]}
                                            onChange={(v) => setHide(v === "hide")}
                                        />
                                        <IconOptions<FogShape["kind"]>
                                            label="Formato"
                                            className="grid-cols-[repeat(auto-fit,minmax(7rem,1fr))]"
                                            value={kind}
                                            options={[
                                                { label: "Pincel", value: "brush", Icon: Brush },
                                                { label: "Retângulo", value: "rect", Icon: Square },
                                                { label: "Polígono", value: "polygon", Icon: Hexagon },
                                            ]}
                                            onChange={choose}
                                        />
                                        {kind === "brush" && (
                                            <SliderField
                                                label="Raio"
                                                name="Raio do pincel"
                                                min={2}
                                                max={256}
                                                step={1}
                                                format={(v) => `${v} px`}
                                                value={radius}
                                                set={size}
                                            />
                                        )}
                                        {kind === "polygon" && (
                                            <Button size="sm" className="w-full" onClick={finish}>
                                                Concluir polígono
                                            </Button>
                                        )}
                                        <p className="text-xs text-muted-foreground">
                                            {touch ? "Dois dedos movem o mapa." : "Esc cancela. Arraste com espaço para mover o mapa."} A visão atual
                                            prevalece.
                                        </p>
                                    </WindowSection>
                                )}
                                <WindowSection title="Reiniciar exploração" Icon={RotateCcw}>
                                    <p className="text-xs text-muted-foreground">Apaga as áreas lembradas e reveladas manualmente.</p>
                                    {selector("Reiniciar para", scope, setScope, scopes)}
                                    <Button size="sm" variant="destructive" className="w-full" disabled={pending} onClick={() => ask(true)}>
                                        Reiniciar exploração
                                    </Button>
                                </WindowSection>
                            </ToolPanel>
                        )}
                    </AnimatePresence>,
                    host,
                )}
            {usable && confirm && (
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

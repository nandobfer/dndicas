import { useEffect, useMemo, useState } from "react"
import { ArrowRight, Loader2, MapPin, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { KIND_LABELS, WALL_CHECKS, type WallCheck, type WallGroup } from "../../barriers/review"
import type { BarrierSaved } from "../../hooks/useCampaignBarriers"
import { useWallReview } from "../../hooks/useWallReview"
import type { Campaign } from "../../types"
import { CheckboxField } from "../CheckboxField"
import { WindowError, WindowSection, WindowState } from "../window"

export type ReviewTarget = { campaign: Campaign; sceneId: string; saved?: BarrierSaved }
type Item = { key: string; group: WallGroup; check?: WallCheck; walls: string[] }

const pieces = (n: number) => `${n} ${n === 1 ? "trecho" : "trechos"}`
/** Uma linha por construção, e outra para os trechos dela que pedem conferência. */
const itemsOf = (groups: readonly WallGroup[]): Item[] =>
    groups.flatMap((group) =>
        [...new Set(group.walls.map((wall) => wall.check))].map((check) => {
            const walls = group.walls.filter((wall) => wall.check === check).map((wall) => wall.id)
            return { key: walls[0]!, group, check, walls }
        }),
    )

/** Revisão das paredes por IA (DND-162): pede, acompanha e aplica só o que o mestre marcou. `mark` destaca paredes no mapa. */
export function WallReview({ target: { campaign, sceneId, saved }, stamp, disabled, mark }: { target: ReviewTarget; stamp: string; disabled: boolean; mark: (walls: ReadonlySet<string> | undefined) => void }) {
    const { dto, settling, failed, retry, busy, problem, start, stop, dismiss, apply } = useWallReview(campaign, sceneId, stamp, saved)
    /** O que o mestre mudou. Sem escolha dele, só o que não pede conferência vem marcado. */
    const [choices, choose] = useState<Record<string, boolean>>({}),
        [focused, focus] = useState<string>(),
        [confirming, confirm] = useState(false)
    const proposal = dto?.proposal,
        groups = proposal?.groups,
        items = useMemo(() => itemsOf(groups ?? []), [groups])
    const chosen = items.filter((item) => choices[item.key] ?? !item.check),
        walls = chosen.flatMap((item) => item.walls),
        usable = !!proposal && !proposal.stale && !settling
    const shown = usable ? (items.find((item) => item.key === focused)?.walls ?? walls).join() : ""
    useEffect(() => {
        mark(shown ? new Set(shown.split(",")) : undefined)
        return () => mark(undefined)
    }, [mark, shown])

    const waiting = !!busy || disabled
    const request = () => {
        choose({})
        focus(undefined)
        void start()
    }
    const send = async () => {
        if (!proposal) return
        await apply({ review: proposal.id, walls, onTable: proposal.onTable })
        confirm(false)
    }
    const ask = (label: string) => (
        <Button size="sm" className="w-full" variant={proposal && !proposal.stale ? "secondary" : "default"} disabled={waiting || !!dto?.blocked} onClick={request}>
            {busy === "start" ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
            {label}
        </Button>
    )
    return (
        <WindowSection title="Revisão por IA" Icon={Sparkles}>
            <WindowState loading={!dto && !failed} error={failed} retry={retry}>
                {dto?.running ? (
                    <div role="status" className="space-y-2 text-xs">
                        <p className="flex items-center gap-2">
                            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
                            Revisando as paredes. Pode fechar este painel e voltar depois.
                        </p>
                        <Button size="sm" variant="secondary" className="w-full" disabled={!!busy} onClick={() => void stop(dto.running!)}>
                            <Square aria-hidden />
                            Parar
                        </Button>
                    </div>
                ) : (
                    dto && (
                        <>
                            {!proposal && (
                                <p className="text-xs text-muted-foreground">
                                    A IA olha o mapa e aponta telhados que deveriam ter parede invisível e paredes que deveriam ser comuns. Nada muda até você aplicar. Cada revisão é uma chamada de IA.
                                </p>
                            )}
                            {proposal?.stale && (
                                <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/15 p-3 text-xs text-amber-200">
                                    As paredes, as portas ou o mapa mudaram depois desta revisão. Ela não pode mais ser aplicada.
                                </p>
                            )}
                            {proposal && !proposal.stale && !items.length && (
                                <p role="status" className="text-xs">
                                    Nenhuma mudança sugerida. As paredes já têm o tipo certo.
                                </p>
                            )}
                            {proposal && !proposal.stale && !!items.length && (
                                <>
                                    <ul className="space-y-2" aria-label="Mudanças sugeridas">
                                        {items.map(({ key, group, check, walls }) => (
                                            <li key={key} className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-2 text-xs">
                                                <CheckboxField
                                                    className="min-w-0 flex-1 items-start text-xs"
                                                    labelClassName="flex-1 space-y-0.5 break-words"
                                                    label={`${group.name}, ${pieces(walls.length)}${check ? ", conferir" : ""}`}
                                                    checked={choices[key] ?? !check}
                                                    disabled={waiting}
                                                    onChange={(on) => choose((now) => ({ ...now, [key]: on }))}
                                                >
                                                    <span className="block font-medium">
                                                        {group.name} · {pieces(walls.length)}
                                                    </span>
                                                    <span className="flex items-center gap-1 text-muted-foreground">
                                                        {KIND_LABELS[group.to === "clear" ? "solid" : "clear"]}
                                                        <ArrowRight className="size-3" aria-label="para" />
                                                        {KIND_LABELS[group.to]}
                                                    </span>
                                                    {group.reason && <span className="block text-muted-foreground">{group.reason}</span>}
                                                    {check && <span className="block text-amber-200">Conferir: {WALL_CHECKS[check].toLowerCase()}.</span>}
                                                </CheckboxField>
                                                <Button
                                                    size="icon"
                                                    className="size-8 shrink-0"
                                                    variant={focused === key ? "default" : "ghost"}
                                                    aria-pressed={focused === key}
                                                    aria-label={`Destacar ${group.name} no mapa`}
                                                    title="Destacar no mapa"
                                                    onClick={() => focus(focused === key ? undefined : key)}
                                                >
                                                    <MapPin aria-hidden />
                                                </Button>
                                            </li>
                                        ))}
                                    </ul>
                                    <Button
                                        size="sm"
                                        className="w-full"
                                        disabled={waiting || !usable || !walls.length}
                                        onClick={() => (proposal.onTable ? confirm(true) : void send())}
                                    >
                                        {busy === "apply" && <Loader2 className="animate-spin" aria-hidden />}
                                        Aplicar selecionadas{walls.length ? ` (${walls.length})` : ""}
                                    </Button>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button size="sm" variant="ghost" disabled={waiting || chosen.length === items.length} onClick={() => choose(Object.fromEntries(items.map((item) => [item.key, true])))}>
                                            Selecionar todas
                                        </Button>
                                        <Button size="sm" variant="ghost" disabled={waiting} onClick={() => void dismiss(proposal.id)}>
                                            Descartar
                                        </Button>
                                    </div>
                                </>
                            )}
                            {dto.failure && !problem && <WindowError>{dto.failure}</WindowError>}
                            {(!proposal || proposal.stale || !items.length) && ask(proposal ? "Revisar de novo" : "Revisar paredes com IA")}
                            {dto.blocked && <p className="text-xs text-muted-foreground">{dto.blocked}</p>}
                        </>
                    )
                )}
                <WindowError>{problem}</WindowError>
            </WindowState>
            {confirming && proposal && (
                <ConfirmDialog
                    open
                    title="Aplicar na cena da mesa?"
                    description={`${pieces(walls.length)} de parede ${walls.length === 1 ? "muda" : "mudam"} de tipo, e o grupo vê a diferença na hora. Você pode desfazer depois.`}
                    confirmLabel="Aplicar"
                    pending={busy === "apply"}
                    onOpenChange={() => confirm(false)}
                    onConfirm={() => void send()}
                />
            )}
        </WindowSection>
    )
}

"use client"

import { useId, useState } from "react"
import { Check, Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { isStale, isUnknown, usePlayAdapt } from "../../hooks/usePlayAdapt"
import { ADAPT_LABELS, clueNeeds, clueTargets, driftOf, impactOf, offeredOptions, previewOf, switchTo, toggleChoice, type AdaptBoard, type AdaptOption, type ClueNeed } from "../../play/adapt"
import type { PlayAdaptInput } from "../../play/adapt-schema"
import type { PlayDto } from "../../play/dto"
import { clockText, playedText, projectionText, type PaceReading } from "../../play/pacing"
import { ROUTE_LABELS, type EditableRoute } from "../../session-routes/constants"
import { useShield } from "./shield-context"

const MINUTE = 60_000
const quoted = (title: string) => `“${title || "Sem nome"}”`
const nameOf = ({ type, title }: Pick<AdaptOption, "type" | "title">) => `${ADAPT_LABELS[type]} ${quoted(title)}`
const impactText = (ms: number | null) => (ms === null ? "sem estimativa" : Math.abs(ms) < MINUTE ? "mesmo tempo" : `${ms < 0 ? "−" : "+"}${playedText(Math.abs(ms))}`)

/** Quanto a noite passa ou sobra, com tudo o que falta. */
function driftText(pacing: PaceReading): string {
    const drift = driftOf(pacing)
    if (!drift) return pacing.end === null ? "Sem um término combinado, não dá para saber se vai faltar ou sobrar tempo." : "Faltam as estimativas das cenas para prever o término."
    const least = drift.missing ? "pelo menos " : ""
    if (Math.abs(drift.ms) < MINUTE) return `No ritmo de agora, a partida termina ${least ? "no mínimo " : ""}na hora combinada.`
    if (drift.ms > 0) return `No ritmo de agora, a partida passa ${least}${playedText(drift.ms)} do combinado.`
    return drift.missing ? "Pelas estimativas que existem, a partida cabe no combinado, mas há cenas sem estimativa." : `No ritmo de agora, sobram ${playedText(-drift.ms)}.`
}

/** Adaptar o restante da partida (DND-178), só com o que já foi preparado. Nada muda antes de confirmar. */
export function ShieldAdapt({ id, play, pacing, close }: { id: string; play: PlayDto; pacing: PaceReading; close: () => void }) {
    const { campaign } = useShield()
    const { query, apply } = usePlayAdapt(campaign.id, play.play.id, play.revision)
    return (
        <section id={id} aria-label="Ajustar o restante da partida" className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/80">
            <p className="text-xs text-white/70">{driftText(pacing)}</p>
            {query.data ? (
                <Board board={query.data} checking={query.isPlaceholderData} apply={apply} pacing={pacing} close={close} />
            ) : query.isError ? (
                <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                    Não foi possível ver os ajustes.
                    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                </p>
            ) : (
                <Skeleton role="status" aria-label="Carregando os ajustes" className="h-20 rounded-xl bg-white/[0.07] motion-reduce:animate-none" />
            )}
        </section>
    )
}

function Board({ board, checking, apply, pacing, close }: { board: AdaptBoard; /** A conta nova ainda não chegou. */ checking: boolean; apply: ReturnType<typeof usePlayAdapt>["apply"]; pacing: PaceReading; close: () => void }) {
    const { state, set: show, paused, unsent } = useShield()
    // O nome vai junto: se a mudança deixar de existir, dá para dizer qual era.
    const [marked, mark] = useState<{ id: string; name: string }[]>([])
    const [picks, pick] = useState<Record<string, string>>({})
    const [confirming, confirm] = useState(false)
    const byId = new Map(board.options.map((option) => [option.id, option]))
    const choices = marked.flatMap((row) => (byId.has(row.id) && !byId.get(row.id)!.blocked ? [row.id] : []))
    // Sem resposta, a conta nova pode já trazer o ajuste aplicado: não é que ele deixou de valer.
    const unknown = apply.isError && isUnknown(apply.error)
    const gone = unknown || apply.isPending ? [] : marked.filter((row) => !choices.includes(row.id))
    const choose = (ids: string[]) => {
        apply.reset()
        mark(ids.map((id) => ({ id, name: nameOf(byId.get(id)!) })))
    }
    const needs = clueNeeds(board, choices)
    const targets = clueTargets(needs, picks)
    const waiting = needs.filter((need) => need.must && !targets.some((row) => row.id === need.clue.id))
    const offered = offeredOptions(board, pacing)
    // O que já está marcado não some da lista porque o relógio andou.
    const listed = (rows: AdaptOption[], gains: boolean) => board.options.filter((option) => rows.includes(option) || (choices.includes(option.id) && (option.type === "condense" || option.type === "skip") === gains))
    const groups = [
        { title: "Para ganhar tempo", rows: listed(offered.gain, true) },
        { title: "Para usar a folga", rows: listed(offered.add, false) },
    ].filter((group) => group.rows.length)
    const now = pacing.withOptional ?? pacing.projected
    const preview = choices.length ? previewOf(board, choices, pacing) : null
    const fits = (key: EditableRoute) => {
        const ids = switchTo(board, key)
        const at = previewOf(board, ids, pacing)?.at
        const served = (key === "essential" ? offered.gain : offered.add).some((option) => ids.includes(option.id))
        return ids.length > 1 && served && (key === "essential" || pacing.end === null || at === undefined || at <= pacing.end)
    }
    const switches = (["essential", "extended"] as const).filter(fits)
    const unsure = pacing.rows.some((row) => !row.resolved && row.left === null)
    const something = choices.length > 0 || targets.length > 0
    const hold = paused ? "Sem conexão com a mesa. Aplique quando ela voltar." : unsent ? "Enviando as marcações da partida…" : checking ? "Refazendo a conta…" : null
    const send = (input: PlayAdaptInput) =>
        apply.mutate(input, {
            onSuccess: () => {
                toast.success("Restante da partida ajustado.")
                close()
            },
            onSettled: () => confirm(false),
        })
    const placeOf = (sceneId: string) => quoted(needs.flatMap((need) => need.places).find((place) => place.id === sceneId)?.title ?? "")

    return (
        <>
            {gone.length > 0 && (
                <p role="status" className="text-xs text-amber-200">
                    A partida mudou, e isto não dá mais para fazer: {gone.map((row) => row.name).join(", ")}.
                </p>
            )}
            {groups.map(({ title, rows }) => (
                <div key={title} role="group" aria-label={title} className="space-y-1.5">
                    <p className="text-xs font-semibold text-white">{title}</p>
                    <ul className="space-y-1">
                        {rows.map((option) => (
                            <Option key={option.id} option={option} impact={impactOf(option, pacing.rows)} on={choices.includes(option.id)} toggle={() => choose(toggleChoice(board, choices, option.id))} />
                        ))}
                    </ul>
                </div>
            ))}
            {!groups.length && (
                <p className="text-xs text-white/70">{unsure ? "Nada preparado para ganhar tempo, e faltam estimativas para saber se cabe mais alguma cena." : "Nada do que você preparou ajusta o tempo daqui em diante."}</p>
            )}
            {switches.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {switches.map((key) => (
                        <Button key={key} size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal pointer-coarse:min-h-11" onClick={() => choose(switchTo(board, key))}>
                            Usar o {ROUTE_LABELS[key]} no restante
                        </Button>
                    ))}
                </div>
            )}
            {needs.length > 0 && (
                <ul aria-label="Pistas" className="space-y-2">
                    {needs.map((need) => (
                        <Clue key={need.clue.id} need={need} value={targets.find((row) => row.id === need.clue.id)?.sceneId ?? ""} onChange={(sceneId) => (apply.reset(), pick({ ...picks, [need.clue.id]: sceneId }))} />
                    ))}
                </ul>
            )}
            {preview && now && (
                <p role="status" className="text-xs tabular-nums text-white/80">
                    Com isto: {projectionText(preview, pacing.now).replace(/^./, (letter) => letter.toLowerCase())}, em vez de {clockText(now.at, pacing.now)}.
                </p>
            )}
            {unknown && (
                <p role="alert" className="flex flex-wrap items-center gap-x-2 text-xs text-amber-200">
                    <span className="min-w-0 flex-1 basis-40">Não deu para confirmar se o ajuste valeu. Tentar de novo não o aplica duas vezes.</span>
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={paused} onClick={() => send(apply.variables)}>
                        Tentar de novo
                    </Button>
                </p>
            )}
            {apply.isError && !unknown && (
                <p role="alert" className="text-xs text-amber-200">
                    {isStale(apply.error) ? "A partida ou o roteiro mudou depois desta sugestão, e nada foi aplicado. A conta foi refeita: confira e aplique de novo." : apiErrorMessage(apply.error, "Não foi possível aplicar. Tente de novo.")}
                </p>
            )}
            {something && hold && <p className="text-xs text-white/60">{hold}</p>}
            <div className="flex flex-wrap items-center gap-1.5">
                {(groups.length > 0 || needs.length > 0) && (
                    <Button size="sm" className="pointer-coarse:min-h-11" disabled={!something || waiting.length > 0 || hold !== null || apply.isPending || unknown} onClick={() => confirm(true)}>
                        {apply.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />} Aplicar
                    </Button>
                )}
                <Button size="sm" variant="ghost" className="h-auto min-h-8 whitespace-normal pointer-coarse:min-h-11" onClick={() => show({ tab: "scenes", sceneId: state.current.sceneId, improvise: "adapt" })}>
                    <Sparkles aria-hidden /> Pedir ideias ao Agente Opex
                </Button>
            </div>
            <ConfirmDialog
                open={confirming}
                onOpenChange={confirm}
                title="Ajustar o restante da partida?"
                description="Vale só para esta partida. O que já aconteceu e o roteiro preparado continuam como estão; cenas novas do Estendido entram no plano da campanha."
                items={[...choices.map((choice) => nameOf(byId.get(choice)!)), ...targets.map((row) => `Pista ${quoted(needs.find((need) => need.clue.id === row.id)!.clue.title)} em ${placeOf(row.sceneId)}`)]}
                confirmLabel="Aplicar"
                pending={apply.isPending}
                confirmDisabled={!something || waiting.length > 0 || hold !== null}
                onConfirm={() => send({ basis: board.basis, choices, clues: targets })}
            />
        </>
    )
}

function Option({ option, impact, on, toggle }: { option: AdaptOption; impact: number | null; on: boolean; toggle: () => void }) {
    const id = useId()
    const { blocked, how, transition, source } = option
    const from = source === "planned" ? null : ROUTE_LABELS[source]
    return (
        <li className="flex items-start gap-2 rounded-lg border border-white/10 p-2">
            <span className="flex h-5 items-center">
                <Checkbox id={id} checked={on} disabled={blocked !== null} aria-describedby={`${id}-more`} onCheckedChange={toggle} />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
                <label htmlFor={id} className={blocked ? "opacity-70" : "cursor-pointer"}>
                    <span className="break-words font-medium text-white">{nameOf(option)}</span> <span className="whitespace-nowrap text-xs tabular-nums text-white/70">{impactText(impact)}</span>
                </label>
                <div id={`${id}-more`} className="space-y-1 text-xs text-white/60 empty:hidden">
                    {blocked && <p className="text-amber-200">{blocked}</p>}
                    {from && <p>Do caminho {from}.</p>}
                    {how && <p className="line-clamp-3 whitespace-pre-line break-words">{how}</p>}
                    {transition && <p className="line-clamp-3 whitespace-pre-line break-words">Transição: {transition}</p>}
                </div>
            </div>
        </li>
    )
}

/** Uma pista que ficou sem cena: onde o grupo ainda pode descobri-la. */
function Clue({ need: { clue, must, places }, value, onChange }: { need: ClueNeed; value: string; onChange: (sceneId: string) => void }) {
    const known = clue.known.find((row) => row.sceneId === value)
    return (
        <li className="space-y-1.5 rounded-lg border border-amber-300/25 bg-amber-500/10 p-2 text-xs">
            <p className="break-words text-amber-100">
                {must ? "Ficaria sem lugar" : "Foi pulada com a cena dela"}: {clue.important && "pista importante "}
                <strong className="font-semibold">{quoted(clue.title)}</strong>.
            </p>
            {clue.locked ? (
                <p className="text-white/70">Ela está bloqueada no roteiro e não muda de cena.{must && " Mantenha a cena dela."}</p>
            ) : !places.length ? (
                <p className="text-white/70">Nenhuma cena por jogar pode recebê-la.{must && " Mantenha a cena dela."}</p>
            ) : (
                <>
                    <Select value={value} onValueChange={onChange}>
                        <SelectTrigger aria-label={`Onde descobrir ${quoted(clue.title)}`}>
                            <SelectValue placeholder="Escolha a cena" />
                        </SelectTrigger>
                        <SelectContent>
                            {places.map((place) => (
                                <SelectItem key={place.id} value={place.id}>
                                    {place.title || "Sem nome"}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {known?.text && <p className="break-words text-white/70">{known.text}</p>}
                </>
            )}
        </li>
    )
}

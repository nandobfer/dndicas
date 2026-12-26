"use client"

import { useId, useState } from "react"
import { Check, Loader2, Sparkles, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { isStale, isUndo, isUnknown, usePlayAdapt } from "../../hooks/usePlayAdapt"
import { ADAPT_LABELS, clueMoves, clueNeeds, clueTargets, driftOf, impactOf, offeredOptions, offeredTypes, placesAfter, previewOf, resourceFates, switchTo, toggleChoice, type AdaptBoard, type AdaptClue, type AdaptItem, type AdaptOption, type AdaptType, type AdaptUndo, type ClueNeed, type ResourceFate } from "../../play/adapt"
import type { PlayAdaptInput, PlayUndoInput } from "../../play/adapt-schema"
import type { PlayDto } from "../../play/dto"
import { clockText, playedText, projectionText, type PaceReading } from "../../play/pacing"
import { ROUTE_LABELS, type EditableRoute } from "../../session-routes/constants"
import { useShield } from "./shield-context"

const MINUTE = 60_000
const quoted = (title: string) => `“${title || "Sem nome"}”`
const nameOf = ({ type, title }: Pick<AdaptOption, "type" | "title">) => `${ADAPT_LABELS[type]} ${quoted(title)}`
const itemName = ({ type, title }: AdaptItem) => (type === "clue" ? `Pista ${quoted(title)}` : nameOf({ type, title }))
const fateText = ({ kind, label, at }: ResourceFate) => `${kind} ${quoted(label)} ${at === null ? "fica de fora" : `continua em ${quoted(at)}`}`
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
export function ShieldAdapt({ id, play, pacing, ignore, close }: { id: string; play: PlayDto; pacing: PaceReading; /** Há uma sugestão para ignorar. */ ignore: ((offered: AdaptType[]) => void) | null; close: () => void }) {
    const { campaign } = useShield()
    const { query, apply } = usePlayAdapt(campaign.id, play.play.id, play.revision)
    return (
        <section id={id} aria-label="Ajustar o restante da partida" className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/80">
            <p className="text-xs text-white/70">{driftText(pacing)}</p>
            {query.data ? (
                <Board board={query.data} script={play.script} checking={query.isPlaceholderData} apply={apply} pacing={pacing} ignore={ignore} close={close} />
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

function Board({ board, script, checking, apply, pacing, ignore, close }: { board: AdaptBoard; script: PlayDto["script"]; /** A conta nova ainda não chegou. */ checking: boolean; apply: ReturnType<typeof usePlayAdapt>["apply"]; pacing: PaceReading; ignore: ((offered: AdaptType[]) => void) | null; close: () => void }) {
    const { state, set: show, paused, unsent } = useShield()
    // O nome vai junto: se a mudança deixar de existir, dá para dizer qual era.
    const [marked, mark] = useState<{ id: string; name: string }[]>([])
    const [picks, pick] = useState<Record<string, string>>({})
    const [confirming, confirm] = useState<"apply" | "undo" | null>(null)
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
    const moves = clueMoves(board, choices)
    const fatesOf = ({ id, type, sceneId }: AdaptOption) => (type === "skip" ? resourceFates(script.scenes, script.blocks, sceneId, placesAfter(board, choices.includes(id) ? choices : toggleChoice(board, choices, id))) : [])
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
    const send = (input: PlayAdaptInput | PlayUndoInput) =>
        apply.mutate(input, {
            onSuccess: () => {
                toast.success(isUndo(input) ? "Ajuste desfeito." : "Restante da partida ajustado.")
                close()
            },
            onSettled: () => confirm(null),
        })
    const placeOf = (sceneId: string) => quoted(needs.flatMap((need) => need.places).find((place) => place.id === sceneId)?.title ?? "")

    const busy = hold !== null || apply.isPending || unknown

    return (
        <>
            {board.undo && <Undo undo={board.undo} disabled={busy} start={() => confirm("undo")} />}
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
                            <Option key={option.id} option={option} fates={fatesOf(option)} impact={impactOf(option, pacing.rows)} on={choices.includes(option.id)} toggle={() => choose(toggleChoice(board, choices, option.id))} />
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
            {moves.length > 0 && (
                <ul aria-label="Pistas que continuam" className="space-y-1 text-xs text-white/70">
                    {moves.map(({ clue, place }) => (
                        <li key={clue.id} className="break-words">
                            {quoted(clue.title)} passa a aparecer em {quoted(place.title)}. <Known clue={clue} />
                        </li>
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
                    <Button size="sm" className="pointer-coarse:min-h-11" disabled={!something || waiting.length > 0 || busy} onClick={() => confirm("apply")}>
                        {apply.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />} Aplicar
                    </Button>
                )}
                {ignore && (
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={apply.isPending || unknown} onClick={() => ignore(offeredTypes(groups.flatMap((group) => group.rows)))}>
                        Ignorar sugestão
                    </Button>
                )}
                <Button size="sm" variant="ghost" className="h-auto min-h-8 whitespace-normal pointer-coarse:min-h-11" onClick={() => show({ tab: "scenes", sceneId: state.current.sceneId, improvise: "adapt" })}>
                    <Sparkles aria-hidden /> Pedir ideias ao Agente Opex
                </Button>
            </div>
            <ConfirmDialog
                open={confirming === "apply"}
                onOpenChange={(open) => confirm(open ? "apply" : null)}
                title="Ajustar o restante da partida?"
                description="Vale só para esta partida. O que já aconteceu e o roteiro preparado continuam como estão; cenas novas do Estendido entram no plano da campanha."
                items={[
                    ...choices.map((choice) => nameOf(byId.get(choice)!)),
                    ...targets.map((row) => `Pista ${quoted(needs.find((need) => need.clue.id === row.id)!.clue.title)} em ${placeOf(row.sceneId)}`),
                    ...moves.map(({ clue, place }) => `Pista ${quoted(clue.title)} em ${quoted(place.title)}`),
                    ...choices.flatMap((choice) => fatesOf(byId.get(choice)!).map(fateText)),
                ]}
                confirmLabel="Aplicar"
                pending={apply.isPending}
                confirmDisabled={!something || waiting.length > 0 || hold !== null}
                onConfirm={() => send({ basis: board.basis, choices, clues: targets })}
            />
            {board.undo && (
                <ConfirmDialog
                    open={confirming === "undo"}
                    onOpenChange={(open) => confirm(open ? "undo" : null)}
                    title="Desfazer o último ajuste?"
                    description="Só o caminho da partida volta. Marcas, pistas encontradas e registros continuam, e uma cena nova do Estendido permanece no plano da campanha."
                    items={[...board.undo.back.map((item) => `Desfazer: ${itemName(item)}`), ...board.undo.kept.map((item) => `Continua: ${itemName(item)}, porque ${item.why}`)]}
                    confirmLabel="Desfazer"
                    pending={apply.isPending}
                    confirmDisabled={busy || board.undo.problem !== null}
                    onConfirm={() => send({ basis: board.basis, id: board.undo!.id })}
                />
            )}
        </>
    )
}

/** O último ajuste aplicado nesta partida, e o que dele ainda dá para desfazer. */
function Undo({ undo: { made, kept, problem }, disabled, start }: { undo: AdaptUndo; disabled: boolean; start: () => void }) {
    return (
        <div role="group" aria-label="Último ajuste" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-white/10 p-2 text-xs text-white/70">
            <div className="min-w-0 flex-1 basis-40 space-y-1 break-words">
                <p>Último ajuste: {made.map(itemName).join(", ")}.</p>
                {problem ? <p className="text-amber-200">{problem}</p> : kept.length > 0 && <p>Nem tudo volta: {kept.map((item) => `${itemName(item)}, porque ${item.why}`).join("; ")}.</p>}
            </div>
            <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={disabled || problem !== null} onClick={start}>
                <Undo2 aria-hidden /> Desfazer
            </Button>
        </div>
    )
}

function Option({ option, fates, impact, on, toggle }: { option: AdaptOption; fates: ResourceFate[]; impact: number | null; on: boolean; toggle: () => void }) {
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
                    {fates.length > 0 && <p className="break-words">{fates.map(fateText).join("; ")}.</p>}
                </div>
            </div>
        </li>
    )
}

/** Quem já sabe da pista que só parte do grupo descobriu. */
function Known({ clue: { partial } }: { clue: AdaptClue }) {
    return partial && <span>{partial.by.length ? `Já sabe: ${partial.by.join(", ")}. ` : ""}Falta descobrir: {partial.missing.join(", ")}.</span>
}

/** Uma pista que ficou sem cena: onde o grupo ainda pode descobri-la. */
function Clue({ need: { clue, must, places }, value, onChange }: { need: ClueNeed; value: string; onChange: (sceneId: string) => void }) {
    const known = clue.known.find((row) => row.sceneId === value)
    return (
        <li className="space-y-1.5 rounded-lg border border-amber-300/25 bg-amber-500/10 p-2 text-xs">
            <p className="break-words text-amber-100">
                {must ? (clue.locked ? "Perderia uma cena" : "Ficaria sem lugar") : "Foi pulada com a cena dela"}: {clue.important && "pista importante "}
                <strong className="font-semibold">{quoted(clue.title)}</strong>. <Known clue={clue} />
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

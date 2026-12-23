"use client"

import { useState } from "react"
import { ArrowDown, ArrowUp, Check, Footprints, Plus, Route, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { ATLAS_COLORS, ATLAS_LIMITS, JOURNEY_KIND_LABELS, JOURNEY_KINDS, type JourneyKind } from "../../atlas/constants"
import type { JourneyStop } from "../../atlas/schema"
import { outline } from "../../atlas/tree"
import type { AtlasJourneyDto, AtlasPlaceDto, AtlasRouteDto, AtlasSuggestionDto } from "../../atlas/types"
import { useAtlasSuggestions, type AtlasActions } from "../../hooks/useCampaignAtlas"
import type { JournalMemberOption } from "../../journal/types"
import { ColorField } from "./ColorField"
import { VisibilityField } from "./VisibilityField"

const KINDS = JOURNEY_KINDS.map((value) => ({ value, label: value === "traveled" ? "Percorrida" : "Planejada", title: JOURNEY_KIND_LABELS[value] }))

export function NewJourney({ actions }: { actions: AtlasActions }) {
    const [open, setOpen] = useState(false)
    const [name, setName] = useState("")
    const [kind, setKind] = useState<JourneyKind>("traveled")
    if (!open)
        return (
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                <Plus aria-hidden /> Nova rota
            </Button>
        )
    return (
        <form
            className="space-y-2 rounded-xl border border-white/10 p-2.5"
            onSubmit={(event) => {
                event.preventDefault()
                if (!name.trim()) return
                void actions.createJourney({ kind, name: name.trim(), color: ATLAS_COLORS[kind === "traveled" ? 0 : 1] }).then((answer) => {
                    if (!answer.ok) return
                    setName("")
                    setOpen(false)
                })
            }}
        >
            <OptionTabs size="sm" aria-label="Tipo da rota" options={KINDS} value={kind} onChange={setKind} />
            <Input autoFocus aria-label="Nome da rota" placeholder="Ex.: A estrada até Valdoria" value={name} maxLength={ATLAS_LIMITS.name} onChange={(event) => setName(event.target.value)} />
            <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    Cancelar
                </Button>
                <Button type="submit" size="sm" disabled={actions.busy || !name.trim()}>
                    Criar rota
                </Button>
            </div>
        </form>
    )
}

/** Paradas que o jogo e o diário sugerem. Citar um lugar não prova a visita: só entra na rota o que o mestre aceitar. */
function Suggestions({ campaignId, journeyId, busy, onAccept, onDismiss }: { campaignId: string; journeyId: string; busy: boolean; onAccept: (rows: readonly AtlasSuggestionDto[]) => void; onDismiss: (keys: readonly string[]) => void }) {
    const query = useAtlasSuggestions(campaignId, journeyId, true)
    const [picked, pick] = useState<ReadonlySet<string>>(new Set())
    const rows = query.data ?? []
    const chosen = rows.filter((row) => picked.has(row.key))
    if (query.isError)
        return (
            <p role="alert" className="text-xs text-white/70">
                Não foi possível buscar as sugestões.{" "}
                <button type="button" className="text-primary underline" onClick={() => void query.refetch()}>
                    Tentar de novo
                </button>
            </p>
        )
    if (!rows.length) return query.isPending ? <p className="text-xs text-white/50">Buscando paradas nas partidas e no diário…</p> : null
    return (
        <section aria-label="Paradas sugeridas" className="space-y-2 rounded-lg border border-sky-400/25 bg-sky-500/10 p-2.5">
            <p className="text-xs text-sky-100">Lugares citados em partidas e acontecimentos. Confirme os que o grupo visitou.</p>
            <ul className="space-y-1.5">
                {rows.map((row) => (
                    <li key={row.key} className="flex items-start gap-2 text-sm">
                        <Checkbox
                            className="mt-0.5"
                            aria-label={`${row.title}, ${row.reason}`}
                            checked={picked.has(row.key)}
                            onCheckedChange={() => {
                                const next = new Set(picked)
                                if (!next.delete(row.key)) next.add(row.key)
                                pick(next)
                            }}
                        />
                        <span className="min-w-0 flex-1">
                            <span className="block break-words text-white/90">{row.title}</span>
                            <span className="block break-words text-[11px] text-white/60">{[row.reason, row.when].filter(Boolean).join(" · ")}</span>
                        </span>
                        <Button size="icon" variant="ghost" aria-label={`Dispensar ${row.title}, ${row.reason}`} disabled={busy} onClick={() => onDismiss([row.key])}>
                            <X aria-hidden />
                        </Button>
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || !chosen.length} onClick={() => onAccept(chosen)}>
                    <Check aria-hidden /> Adicionar marcadas
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onAccept(rows)}>
                    Adicionar todas
                </Button>
            </div>
        </section>
    )
}

/** Tudo o que o mestre muda numa rota. Cada ação é gravada na hora, com a revisão que ele viu. */
export function JourneyEditor({ campaignId, journey, places, members, route, actions, onStop, onTrace }: { campaignId: string; journey: AtlasJourneyDto; places: readonly AtlasPlaceDto[]; members: readonly JournalMemberOption[]; /** A rota como o mapa aberto a mostra. */ route: AtlasRouteDto | null; actions: AtlasActions; onStop: (entryId: string) => void; onTrace: (from: string, to: string) => void }) {
    const master = journey.master!
    const [name, setName] = useState(journey.name)
    const [removing, remove] = useState(false)
    const titles = new Map([...places.map((place) => [place.entryId, place.title] as const), ...journey.stops.map((stop) => [stop.entryId, stop.title] as const)])
    const { stops } = master
    const disabled = actions.busy
    const save = (changes: Parameters<AtlasActions["updateJourney"]>[2]) => void actions.updateJourney(journey.id, master.revision, changes)
    const add = (rows: readonly Pick<JourneyStop, "entryId" | "source">[]) => save({ stops: [...stops, ...rows.map((row) => ({ id: randomId(), ...row }))].slice(0, ATLAS_LIMITS.stops) })
    const move = (from: number, to: number) => {
        const next = [...stops]
        next.splice(to, 0, ...next.splice(from, 1))
        save({ stops: next })
    }
    /** As duas paradas aparecem em pontos diferentes e seguidos do mapa aberto. */
    const drawable = (i: number) => !!route?.stops.some((group, g) => group.numbers.at(-1) === i && route.stops[g + 1]?.numbers[0] === i + 1)
    return (
        <>
            {stops.length ? (
                <ol className="space-y-1 text-sm">
                    {stops.map((stop, i) => (
                        <li key={stop.id} className="flex flex-wrap items-center gap-0.5">
                            <span className="w-6 shrink-0 text-right tabular-nums text-white/50">{i + 1}.</span>
                            <button type="button" onClick={() => onStop(stop.entryId)} className="min-h-8 min-w-0 flex-1 truncate rounded px-1.5 text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary">
                                {titles.get(stop.entryId) ?? "Registro excluído"}
                            </button>
                            {i > 0 && drawable(i) && (
                                <Button size="icon" variant="ghost" disabled={disabled} aria-label={`Desenhar o caminho da parada ${i} à ${i + 1}`} onClick={() => onTrace(stops[i - 1]!.id, stop.id)}>
                                    <Route aria-hidden />
                                </Button>
                            )}
                            <Button size="icon" variant="ghost" disabled={disabled || !i} aria-label={`Subir a parada ${i + 1}`} onClick={() => move(i, i - 1)}>
                                <ArrowUp aria-hidden />
                            </Button>
                            <Button size="icon" variant="ghost" disabled={disabled || i === stops.length - 1} aria-label={`Descer a parada ${i + 1}`} onClick={() => move(i, i + 1)}>
                                <ArrowDown aria-hidden />
                            </Button>
                            <Button size="icon" variant="ghost" disabled={disabled} aria-label={`Tirar a parada ${i + 1}`} onClick={() => save({ stops: stops.filter((other) => other.id !== stop.id) })}>
                                <X aria-hidden />
                            </Button>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="text-sm text-white/60">Nenhuma parada ainda.</p>
            )}
            <Select value="" disabled={disabled || !places.length || stops.length >= ATLAS_LIMITS.stops} onValueChange={(entryId) => add([{ entryId, source: { kind: "manual", key: "" } }])}>
                <SelectTrigger aria-label="Adicionar parada" className="h-9 w-full">
                    <SelectValue placeholder="Adicionar parada…" />
                </SelectTrigger>
                <SelectContent>
                    {outline(places).map((place) => (
                        <SelectItem key={place.id} value={place.entryId}>
                            {place.title}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {journey.kind === "traveled" && (
                <Suggestions campaignId={campaignId} journeyId={journey.id} busy={disabled} onAccept={(rows) => add(rows.map(({ entryId, source, key }) => ({ entryId, source: { kind: source, key } })))} onDismiss={(keys) => save({ dismissed: [...master.dismissed, ...keys].slice(-ATLAS_LIMITS.dismissed) })} />
            )}
            {journey.kind === "planned" && (
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => save({ kind: "traveled" })}>
                    <Footprints aria-hidden /> Marcar como percorrida
                </Button>
            )}
            <VisibilityField value={master.visibility} members={members} disabled={disabled} onChange={(visibility) => save({ visibility })} />
            <form
                className="flex gap-2"
                onSubmit={(event) => {
                    event.preventDefault()
                    if (name.trim() && name.trim() !== journey.name) save({ name: name.trim() })
                }}
            >
                <Input aria-label="Nome da rota" value={name} maxLength={ATLAS_LIMITS.name} onChange={(event) => setName(event.target.value)} />
                <Button type="submit" size="sm" variant="outline" className="h-9" disabled={disabled || !name.trim() || name.trim() === journey.name}>
                    Renomear
                </Button>
            </form>
            <ColorField value={journey.color} disabled={disabled} onChange={(color) => save({ color })} />
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => remove(true)}>
                <Trash2 aria-hidden /> Excluir rota
            </Button>
            <ConfirmDialog open={removing} onOpenChange={remove} title="Excluir esta rota?" description={`“${journey.name}” sai do atlas de todos. Os lugares e o diário continuam como estão.`} confirmLabel="Excluir" variant="destructive" pending={disabled} onConfirm={() => void actions.removeJourney(journey.id, master.revision).then((answer) => answer.ok && remove(false))} />
        </>
    )
}

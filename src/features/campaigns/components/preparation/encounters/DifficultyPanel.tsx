"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, Lightbulb, Minus, Plus, Users } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Switch } from "@/components/ui/opex/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { countedHeroes } from "../../../adventures/party"
import { DIFFICULTIES, RATING_LABELS, SIDES, SIDE_LABELS, TERRAINS, TERRAIN_LABELS, type Side, type Terrain } from "../../../encounters/constants"
import { assess, suggest } from "../../../encounters/difficulty"
import type { EncounterDto } from "../../../encounters/dto"
import type { Hero, Unit } from "../../../encounters/types"
import { gapText, groupUnits, listText, plural, suggestionText, warningText, xpText, type UnitGroup } from "../../../encounters/view"
import { Panel, RatingBadge, type PanelProps } from "./encounter-ui"

const DIFFICULTY_OPTIONS = DIFFICULTIES.map((value) => ({ value, label: RATING_LABELS[value] }))
const START = "inicio"
const MIXED = "misto"

export function DifficultyPanel({ dto, actions, editable, openCast }: PanelProps & { openCast: () => void }) {
    const { units, heroes, waves, terrain, target, expected } = dto
    const counting = useMemo(() => countedHeroes(heroes, expected ?? null), [heroes, expected])
    const assessment = useMemo(() => assess(units, counting, waves, terrain), [units, counting, waves, terrain])
    const suggestion = useMemo(() => suggest(units, assessment, target), [units, assessment, target])
    const { budget, stages, counted, gaps, warnings } = assessment
    const listed = groupUnits(units.filter((unit) => unit.listed))
    const gone = groupUnits(units.filter((unit) => !unit.listed))
    return (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-4">
                <Panel title="Criaturas" aside={<Button size="sm" variant="ghost" onClick={openCast}><Users aria-hidden /> Elenco da mesa</Button>}>
                    {listed.length ? (
                        <ul className="space-y-2">
                            {listed.map((group) => (
                                <GroupRow key={group.id} group={group} dto={dto} actions={actions} editable={editable} />
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-white/60">O roteiro ainda não diz quem participa deste encontro.</p>
                    )}
                    {gone.length > 0 && <p className="text-xs text-amber-200">Não estão mais no roteiro e saíram da conta: {listText(gone.map(({ name }) => name))}. As posições continuam guardadas.</p>}
                </Panel>
                <Panel title="Grupo">
                    {heroes.length ? (
                        <ul className="space-y-2">
                            {heroes.map((hero) => (
                                <HeroRow key={hero.characterId} hero={hero} disabled={!editable} set={(on) => void actions.edit({ type: "party", characterId: hero.characterId, out: !on })} />
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-white/60">
                            Nenhum personagem na campanha ainda.{expected && ` A conta usa o grupo previsto: ${plural(expected.size, "personagem", "personagens")} de nível ${expected.level}.`}
                        </p>
                    )}
                </Panel>
            </div>
            <div className="min-w-0 space-y-4">
                <Panel title="Dificuldade estimada" aside={<RatingBadge rating={stages.at(-1)!.adjusted} />}>
                    <ul aria-label="Dificuldade por momento" className="space-y-2 text-sm">
                        {stages.map((stage, i) => (
                            <li key={stage.waveId ?? START} className="flex flex-wrap items-center gap-2">
                                <span className="mr-auto min-w-0 break-words text-white/80">{i ? `Com “${waves[i - 1]!.name}”` : "No início"}</span>
                                <span className="text-xs tabular-nums text-white/60">
                                    {plural(stage.enemies, "inimigo", "inimigos")}, {stage.partial ? "pelo menos " : ""}
                                    {xpText(stage.xp)}
                                </span>
                                <RatingBadge rating={stage.adjusted} />
                            </li>
                        ))}
                    </ul>
                    {gaps.map((gap) => (
                        <p key={gap.kind} className="flex items-start gap-2 text-sm text-amber-200">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {gapText(gap)}
                        </p>
                    ))}
                    <div className="space-y-2">
                        <p className="text-xs font-semibold text-white/60">Dificuldade desejada</p>
                        <OptionTabs aria-label="Dificuldade desejada" size="sm" options={DIFFICULTY_OPTIONS} value={target} disabled={!editable} onChange={(value) => void actions.edit({ type: "settings", target: value })} />
                    </div>
                    {suggestion && (
                        <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
                            <p className="flex items-start gap-2">
                                <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                                <span>
                                    {suggestionText(suggestion)}. O encontro fica com {xpText(suggestion.xp)}: {RATING_LABELS[suggestion.rating]}.
                                </span>
                            </p>
                            <Button size="sm" variant="outline" disabled={!editable || actions.busy} onClick={() => void actions.edit({ type: "units", keys: suggestion.keys, patch: { out: suggestion.kind === "out" } })}>
                                Aplicar sugestão
                            </Button>
                        </div>
                    )}
                    <div className="space-y-1">
                        <p id="terreno-do-encontro" className="text-xs font-semibold text-white/60">
                            Terreno
                        </p>
                        <Select value={terrain} disabled={!editable} onValueChange={(value) => void actions.edit({ type: "settings", terrain: value as Terrain })}>
                            <SelectTrigger aria-labelledby="terreno-do-encontro">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {TERRAINS.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {TERRAIN_LABELS[value]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {terrain !== "neutral" && <p className="text-xs text-white/60">Ajuste seu: a leitura {terrain === "party" ? "desce" : "sobe"} um grau. O XP não muda.</p>}
                    </div>
                </Panel>
                {warnings.length > 0 && (
                    <Panel title="Atenção">
                        <ul className="list-disc space-y-1 pl-5 text-sm text-amber-100">
                            {warnings.map((warning) => (
                                <li key={warning.kind}>{warningText(warning)}</li>
                            ))}
                        </ul>
                    </Panel>
                )}
                <Panel title="Como a conta foi feita">
                    <div className="space-y-2 text-sm text-white/75">
                        <p>
                            Regras de 2024 (SRD 5.2.1): cada personagem soma um valor de XP pelo próprio nível, e o total é comparado ao XP dos inimigos. É uma estimativa, não uma garantia.
                        </p>
                        {budget && (
                            <ul aria-label="Limites do grupo" className="flex flex-wrap gap-2 text-xs tabular-nums">
                                {DIFFICULTIES.map((value) => (
                                    <li key={value} className="rounded-full border border-white/15 px-2 py-0.5">
                                        {RATING_LABELS[value]}: até {xpText(budget[value])}
                                    </li>
                                ))}
                            </ul>
                        )}
                        <p>Grupo: {counted.heroes.length ? listText(counted.heroes.map(({ name, level }) => `${name} (${level === null ? "nível desconhecido" : `nível ${level}`})`)) : "ninguém contado"}.</p>
                        <p>Inimigos: {counted.enemies.length ? listText(groupUnits(counted.enemies).map(({ name, units: rows }) => `${rows.length}× ${name} (${rows[0]!.xp === null ? "XP desconhecido" : `${xpText(rows[0]!.xp)} cada`})`)) : "nenhum"}.</p>
                        {counted.outside.length > 0 && <p>Fora da conta, por serem aliados ou neutros: {listText(groupUnits(counted.outside).map(({ name }) => name))}.</p>}
                        {counted.repeated.length > 0 && <p>A mesma ficha aparece em mais de uma linha e conta uma vez só: {listText(counted.repeated)}.</p>}
                        <p>PV baixos, condições e táticas não entram na conta: aparecem só como avisos.</p>
                    </div>
                </Panel>
            </div>
        </div>
    )
}

function HeroRow({ hero, set, disabled }: { hero: Hero; set: (on: boolean) => void; disabled: boolean }) {
    return (
        <li className="flex items-center gap-3 rounded-xl border border-white/10 p-3 text-sm">
            <div className="mr-auto min-w-0">
                <p className="break-words font-medium text-white">{hero.name}</p>
                <p className="text-xs text-white/60">
                    {[hero.owner, hero.level === null ? "nível desconhecido" : `nível ${hero.level}`, hero.hp && `${hero.hp.current}/${hero.hp.max} PV`, hero.exhaustion > 0 && `exaustão ${hero.exhaustion}`, ...hero.conditions].filter(Boolean).join(" · ")}
                </p>
            </div>
            <Switch aria-label={`${hero.name} participa do encontro`} checked={!hero.out} disabled={disabled} onCheckedChange={set} />
        </li>
    )
}

const same = <T,>(rows: readonly Unit[], read: (unit: Unit) => T): T | undefined => (rows.every((row) => read(row) === read(rows[0]!)) ? read(rows[0]!) : undefined)

function GroupRow({ group, dto, actions, editable }: { group: UnitGroup; dto: EncounterDto; actions: PanelProps["actions"]; editable: boolean }) {
    const [apart, split] = useState(false)
    const { units, name } = group
    const active = units.filter((unit) => !unit.out)
    const first = units[0]!
    const many = units.length > 1
    const patch = (rows: readonly Unit[], value: { out?: boolean; waveId?: string | null; side?: Side; hidden?: boolean }) => rows.length && void actions.edit({ type: "units", keys: rows.map(({ key }) => key), patch: value })
    const wave = (rows: readonly Unit[], label: string) => {
        const value = same(rows, (unit) => unit.waveId)
        return (
            <Select value={value === undefined ? MIXED : (value ?? START)} disabled={!editable} onValueChange={(next) => next !== MIXED && patch(rows, { waveId: next === START ? null : next })}>
                <SelectTrigger aria-label={`Quando entra: ${label}`} className="h-8 w-44 max-w-full text-xs">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {value === undefined && <SelectItem value={MIXED}>Em momentos diferentes</SelectItem>}
                    <SelectItem value={START}>No início</SelectItem>
                    {dto.waves.map((row) => (
                        <SelectItem key={row.id} value={row.id}>
                            {row.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        )
    }
    const veil = (rows: readonly Unit[], label: string) => (
        <label className="flex items-center gap-1.5 text-xs text-white/70">
            <Switch aria-label={`Começa oculto: ${label}`} checked={rows.every((unit) => unit.hidden)} disabled={!editable} onCheckedChange={(hidden) => patch(rows, { hidden })} /> Oculto
        </label>
    )
    return (
        <li data-testid="encounter-group" className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <div className="mr-auto min-w-0">
                    <p className="break-words font-medium text-white">{name}</p>
                    <p className="text-xs text-white/60">{!first.npcId ? "Ainda sem ficha" : first.xp === null ? "Sem nível de desafio" : `ND ${first.cr ?? "?"}, ${xpText(first.xp)}`}</p>
                </div>
                <Button size="icon" className="size-8" variant="outline" aria-label={`Menos ${name}`} disabled={!editable || !active.length} onClick={() => patch(active.slice(-1), { out: true })}>
                    <Minus aria-hidden />
                </Button>
                <span className="min-w-14 text-center text-xs tabular-nums" aria-label={`${active.length} de ${units.length} no encontro`}>
                    {active.length} de {units.length}
                </span>
                <Button size="icon" className="size-8" variant="outline" aria-label={`Mais ${name}`} title={active.length === units.length ? "Para trazer mais, aumente a quantidade no Elenco da mesa." : undefined} disabled={!editable || active.length === units.length} onClick={() => patch(units.filter((unit) => unit.out).slice(0, 1), { out: false })}>
                    <Plus aria-hidden />
                </Button>
            </div>
            {active.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                    <Select value={same(units, (unit) => unit.side) ?? "enemy"} disabled={!editable} onValueChange={(side) => patch(units, { side: side as Side })}>
                        <SelectTrigger aria-label={`Lado de ${name}`} className="h-8 w-32 text-xs">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {SIDES.map((side) => (
                                <SelectItem key={side} value={side}>
                                    {SIDE_LABELS[side]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {wave(active, name)}
                    {veil(active, name)}
                    {many && (
                        <Button size="sm" variant="ghost" aria-expanded={apart} aria-label={`Ajustar cada ${name}`} onClick={() => split(!apart)}>
                            <ChevronDown className={apart ? "rotate-180" : undefined} aria-hidden /> Uma a uma
                        </Button>
                    )}
                </div>
            )}
            {apart && many && (
                <ul className="space-y-2 border-l border-white/10 pl-3">
                    {active.map((unit) => {
                        const label = `${name} ${unit.slot}`
                        return (
                            <li key={unit.key} className="flex flex-wrap items-center gap-3">
                                <span className="mr-auto text-xs text-white/80">
                                    {label}
                                    {unit.hp && ` · ${unit.hp.current}/${unit.hp.max} PV`}
                                </span>
                                {wave([unit], label)}
                                {veil([unit], label)}
                            </li>
                        )
                    })}
                </ul>
            )}
        </li>
    )
}

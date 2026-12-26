"use client"

import { useMemo, useRef } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { countedHeroes } from "../../../adventures/party"
import { gapsOf } from "../../../encounters/alternatives"
import { ALTERNATIVE_KINDS, ALTERNATIVE_LABELS, ENCOUNTER_LIMITS as L, type AlternativeKind } from "../../../encounters/constants"
import { DURATION_EXPERIENCE, DURATION_SETUP, DURATION_TURNS, estimateDuration, type Duration } from "../../../encounters/duration"
import type { AlternativeInput } from "../../../encounters/schema"
import type { Alternative } from "../../../encounters/types"
import { minutesFrom, type ExitField } from "../../../encounters/unsaved"
import { alternativeGapText, gapText, MISSING_TEXT, rangeText } from "../../../encounters/view"
import type { ExitDrafts } from "../../../hooks/useExitDrafts"
import { DraftExits } from "./DraftExits"
import { Panel, SavedText, type PanelProps } from "./encounter-ui"

const NONE = "nenhum"
const numbers = new Intl.NumberFormat("pt-BR")
const spread = ({ min, max }: { min: number; max: number }) => `${numbers.format(min)} a ${numbers.format(max)}`

/** Duração estimada e as saídas preparadas (DND-177). Só o mestre vê; nada aqui muda a luta. */
export function AlternativesPanel({ dto, actions, editable, drafts }: PanelProps & { drafts: ExitDrafts }) {
    const { units, heroes, expected, waves, terrain, experience, alternatives } = dto
    const duration = useMemo(() => estimateDuration({ units, heroes: countedHeroes(heroes, expected ?? null), waves, terrain, experience }), [units, heroes, expected, waves, terrain, experience])
    const adding = useRef<HTMLButtonElement>(null)
    const add = () => void actions.edit({ type: "alternative", alternative: { id: randomId(), kind: "retreat", title: nameFor(alternatives), condition: "", how: "", consequences: "", minutes: null, waveId: null } })
    return (
        <div className="space-y-4">
            <DurationPanel dto={dto} duration={duration} />
            <Panel
                title="Saídas do encontro"
                aside={
                    <Button ref={adding} size="sm" variant="outline" className="pointer-coarse:min-h-11" disabled={!editable || alternatives.length >= L.alternatives || actions.busy} onClick={add}>
                        <Plus aria-hidden /> Adicionar saída
                    </Button>
                }
            >
                <p className="text-sm text-white/60">Formas de terminar, encurtar ou mudar a luta se o tempo apertar. O Escudo mostra estas opções durante o encontro, e nada acontece sem você usar.</p>
                <DraftExits dto={dto} actions={actions} editable={editable} />
                {drafts.rows.length ? (
                    <ul aria-label="Saídas" className="space-y-3">
                        {drafts.rows.map(({ row, gone }) => (
                            <AlternativeRow key={row.id} row={row} gone={gone} drafts={drafts} dto={dto} duration={duration} actions={actions} editable={editable} removed={() => adding.current?.focus()} />
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-white/70">Nenhuma saída preparada. Peça sugestões à IA ou escreva a sua.</p>
                )}
            </Panel>
        </div>
    )
}

function nameFor(rows: readonly Alternative[]) {
    const names = new Set(rows.map(({ title }) => title))
    let n = rows.length + 1
    while (names.has(`Saída ${n}`)) n++
    return `Saída ${n}`
}

function DurationPanel({ dto, duration }: { dto: PanelProps["dto"]; duration: Duration }) {
    const { range, atLeast, missing, gaps, rounds, waves } = duration
    const { hero, creature } = DURATION_TURNS
    const factor = dto.experience ? DURATION_EXPERIENCE[dto.experience] : 1
    return (
        <Panel title="Duração estimada">
            {range ? <p className="text-lg font-semibold text-white first-letter:uppercase">{rangeText(range, atLeast)}</p> : <p className="text-sm text-white/70">{missing && MISSING_TEXT[missing]}</p>}
            {gaps.filter((gap) => gap.kind !== "party").map((gap) => (
                <p key={gap.kind} className="break-words text-sm text-amber-200">
                    {gapText(gap)}
                </p>
            ))}
            {waves.length > 0 && (
                <ul aria-label="Duração com reforços" className="space-y-1 text-sm text-white/70">
                    {waves.map(({ waveId, range: more }) => (
                        <li key={waveId} className="break-words">
                            Com {dto.waves.find((wave) => wave.id === waveId)?.name}, mais {rangeText(more)}.
                        </li>
                    ))}
                </ul>
            )}
            {rounds && (
                <p className="text-xs text-white/60">
                    Conta com {rounds.min} a {rounds.max} rodadas, {spread(hero)} min por turno de personagem, {spread(creature)} min por criatura e {DURATION_SETUP} min para montar a cena.
                    {factor !== 1 && ` Ajustada para um grupo ${factor > 1 ? "iniciante" : "experiente"}.`} É uma estimativa nossa, não uma regra do jogo.
                </p>
            )}
        </Panel>
    )
}

function AlternativeRow({ row, gone, drafts, dto, duration, actions, editable, removed }: { row: Alternative; /** A IA a trocou, ou outra janela a apagou, com texto ainda por gravar. */ gone: boolean; drafts: ExitDrafts; dto: PanelProps["dto"]; duration: Duration; removed: () => void } & Pick<PanelProps, "actions" | "editable">) {
    const save = (patch: Partial<Omit<AlternativeInput, "id">>) => actions.edit({ type: "alternative-edit", id: row.id, patch })
    const gaps = gapsOf(row, { units: dto.units, waves: dto.waves, extra: duration.waves })
    const keeping = drafts.keeping === row.id
    /** O texto só deixa de estar guardado quando a gravação vale. A saída que sumiu não tem onde gravar: espera o mestre decidir. */
    const wired = (name: ExitField, value: string, patchOf: (text: string) => Partial<Omit<AlternativeInput, "id">>) => ({
        value,
        unsaved: drafts.textOf(row.id, name),
        disabled: !editable || keeping,
        onWrite: (text: string) => drafts.write(row, name, text, value),
        onSave: async (text: string) => {
            if (gone) return false
            const ok = await save(patchOf(text))
            if (ok) drafts.saved(row.id, name, text)
            return ok
        },
    })
    const field = (name: "condition" | "how" | "consequences") => ({ ...wired(name, row[name], (text) => ({ [name]: text })), max: L.text, multiline: true })
    const full = dto.alternatives.length >= L.alternatives
    const keep = async () => {
        if (await drafts.keep(row.id, randomId(), dto.waves, (alternative) => actions.edit({ type: "alternative", alternative }))) removed()
    }
    const leave = () => {
        drafts.forget(row.id)
        removed()
    }
    return (
        <li aria-label={row.title} className={cn("space-y-3 rounded-xl border p-3", gone ? "border-amber-400/40" : "border-white/10")}>
            <div role="status" className="empty:hidden">
                {gone && <p className="text-sm text-amber-200">Esta sugestão foi trocada ou apagada enquanto você escrevia. Seu texto continua aqui, mas ainda não foi salvo.{full && ` O encontro já tem ${L.alternatives} saídas: remova uma para manter esta.`}</p>}
            </div>
            <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                    <SavedText label="Nome da saída" required max={L.name} {...wired("title", row.title, (title) => ({ title }))} />
                </div>
                {!gone && (
                    <Button size="icon" variant="ghost" className="pointer-coarse:size-11" aria-label={`Remover ${row.title}`} disabled={!editable} onClick={() => void actions.edit({ type: "alternative-remove", id: row.id }).then((ok) => ok && leave())}>
                        <Trash2 aria-hidden />
                    </Button>
                )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <Choice id={`tipo-${row.id}`} label="Tipo" value={row.kind} disabled={!editable || gone} onChange={(kind) => void save({ kind: kind as AlternativeKind })} options={ALTERNATIVE_KINDS.map((kind) => [kind, ALTERNATIVE_LABELS[kind]])} />
                <SavedText label="Minutos para conduzir (opcional)" max={3} {...wired("minutes", row.minutes === null ? "" : String(row.minutes), (text) => ({ minutes: minutesFrom(text) }))} />
                {row.kind === "reinforcement" && (
                    <Choice id={`reforco-${row.id}`} label="Reforço" value={row.waveId ?? NONE} disabled={!editable || gone} onChange={(id) => void save({ waveId: id === NONE ? null : id })} options={[[NONE, dto.waves.length ? "Nenhum escolhido" : "Nenhum reforço preparado"], ...dto.waves.map((wave) => [wave.id, wave.name] as const)]} />
                )}
            </div>
            <SavedText {...field("condition")} label="Quando oferecer" placeholder="Ex.: quando metade dos goblins cair" />
            <SavedText {...field("how")} label="Como conduzir" placeholder="Ex.: o líder abaixa a arma e pede para falar" />
            <SavedText {...field("consequences")} label="O que muda depois" placeholder="Ex.: o grupo fica devendo um favor" />
            {gone && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" disabled={!editable || full || actions.busy} onClick={() => void keep()}>
                        Manter como minha saída
                    </Button>
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={actions.busy} onClick={leave}>
                        Descartar texto
                    </Button>
                </div>
            )}
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {row.origin === "ai" && <span className="text-white/60">{row.edited ? "Sugestão da IA, ajustada por você" : "Sugestão da IA"}</span>}
                {gaps.map((gap) => (
                    <span key={gap.kind} className="break-words text-amber-200">
                        {alternativeGapText(gap)}
                    </span>
                ))}
            </p>
        </li>
    )
}

function Choice({ id, label, value, options, disabled, onChange }: { id: string; label: string; value: string; options: readonly (readonly [string, string])[]; disabled: boolean; onChange: (value: string) => void }) {
    return (
        <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium" id={id}>
                {label}
            </p>
            <Select value={value} disabled={disabled} onValueChange={onChange}>
                <SelectTrigger aria-labelledby={id}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map(([key, text]) => (
                        <SelectItem key={key} value={key}>
                            {text}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}

"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { TimePicker } from "@/components/ui/opex/time-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { clockText, nextClock, PACE_LIMITS as L, playedText, projectionText, rowText, type PaceReading, type PaceRow } from "../../play/pacing"
import type { PaceSettings } from "../../play/types"
import { timeText } from "../../session-prep/timing"

const MINUTE = 60_000
const STEP = L.step * MINUTE
const NO_CLIMAX = "nenhum"
type EndKind = "clock" | "played" | "none"

/** Minutos inteiros, enviados ao sair do campo. Fora do limite, o texto fica e o campo diz o que aceita. */
function MinutesField({ id, label, name, value, min, max, empty, onChange }: { id: string; label?: string; name?: string; value: number | null; min: number; max: number; /** Vazio é aceito, e quer dizer isto. */ empty?: string; onChange: (minutes: number | null) => void }) {
    const [typed, type] = useState<string | null>(null)
    const text = typed ?? (value === null ? "" : String(value))
    const parsed = text === "" ? null : Number(text)
    const wrong = typed !== null && (parsed === null ? empty === undefined : parsed < min || parsed > max)
    const commit = () => {
        if (typed === null || wrong) return
        type(null)
        if (parsed !== value) onChange(parsed)
    }
    return (
        <div className="min-w-0 space-y-1">
            {label && (
                <label htmlFor={id} className="block text-xs font-medium text-white">
                    {label}
                </label>
            )}
            <span className="flex items-center gap-1.5 text-xs text-white/60">
                <Input
                    id={id}
                    inputMode="numeric"
                    className="h-9 w-20 tabular-nums pointer-coarse:h-11"
                    aria-label={name}
                    aria-invalid={wrong}
                    aria-describedby={wrong ? `${id}-error` : undefined}
                    placeholder={empty}
                    value={text}
                    onChange={(event) => type(event.target.value.replace(/\D/g, "").slice(0, 4))}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key !== "Enter") return
                        event.preventDefault()
                        commit()
                    }}
                />
                min
            </span>
            {wrong && (
                <p id={`${id}-error`} role="alert" className="text-xs text-amber-200">
                    De {min} a {max} minutos.
                </p>
            )}
        </div>
    )
}

/** Os dois atalhos ao lado do valor, de 15 em 15 minutos. */
function Steps({ what, less, more, change }: { what: string; less: boolean; more: boolean; change: (minutes: number) => void }) {
    return (
        <>
            {([-L.step, L.step] as const).map((minutes) => (
                <Button key={minutes} type="button" size="sm" variant="outline" className="tabular-nums pointer-coarse:min-h-11" disabled={minutes < 0 ? !less : !more} aria-label={`${what}: ${L.step} minutos ${minutes < 0 ? "a menos" : "a mais"}`} onClick={() => change(minutes)}>
                    {minutes < 0 ? "−" : "+"}
                    {L.step}
                </Button>
            ))}
        </>
    )
}

function EndField({ settings, pacing, set }: { settings: PaceSettings; pacing: PaceReading; set: (next: PaceSettings) => void }) {
    const id = useId()
    const { end } = settings
    // Escolhida, mas ainda sem o valor: nada é inventado no lugar dele.
    const [asking, ask] = useState<EndKind | null>(null)
    const kind = asking ?? end?.type ?? "none"
    const save = (next: PaceSettings["end"]) => {
        ask(null)
        set({ ...settings, end: next })
    }
    const { now, remaining, time } = pacing
    const pick = (next: EndKind) => {
        if (next === kind) return
        if (next === "none") return end ? save(null) : ask(null)
        if (next === end?.type) return ask(null)
        const left = remaining !== null && remaining > 0 ? remaining : null
        if (left === null) return ask(next)
        // Trocar o modo mantém o mesmo término, no horário ou na duração cheia mais perto.
        if (next === "clock") return save({ type: "clock", at: Math.max(now + MINUTE, Math.round((now + left) / STEP) * STEP) })
        save({ type: "played", minutes: Math.min(L.minutes.max, Math.max(L.minutes.min, Math.round((time.total + left) / STEP) * L.step)) })
    }
    const at = end?.type === "clock" ? end.at : null
    const minutes = end?.type === "played" ? end.minutes : null
    const clock = at === null ? "" : `${String(new Date(at).getHours()).padStart(2, "0")}:${String(new Date(at).getMinutes()).padStart(2, "0")}`
    return (
        <div className="space-y-2">
            <span id={`${id}-end`} className="block text-xs font-medium text-white">
                Como a partida termina
            </span>
            <OptionTabs
                aria-labelledby={`${id}-end`}
                className="pointer-coarse:[&>button]:min-h-11"
                value={kind}
                options={[
                    { value: "clock", label: "Hora de término" },
                    { value: "played", label: "Tempo de jogo" },
                    { value: "none", label: "Sem limite" },
                ]}
                onChange={pick}
            />
            {kind === "clock" && (
                <div className="flex flex-wrap items-center gap-1.5">
                    <TimePicker className="w-40 pointer-coarse:h-11" aria-label="Hora de término" step={L.step} max="23:45" value={clock} onChange={(time) => save({ type: "clock", at: nextClock(time, now) })} />
                    {at !== null && <Steps what="Hora de término" less={at - STEP > now} more={at + STEP <= now + L.ahead * MINUTE} change={(minutes) => save({ type: "clock", at: at + minutes * MINUTE })} />}
                </div>
            )}
            {kind === "played" && (
                <div className="flex flex-wrap items-start gap-1.5">
                    <MinutesField id={`${id}-minutes`} name="Tempo de jogo, em minutos" value={minutes} {...L.minutes} onChange={(next) => next !== null && save({ type: "played", minutes: next })} />
                    {minutes !== null && <Steps what="Tempo de jogo" less={minutes - L.step >= L.minutes.min} more={minutes + L.step <= L.minutes.max} change={(change) => save({ type: "played", minutes: minutes + change })} />}
                </div>
            )}
            <p className="text-xs text-white/60">
                {kind === "clock"
                    ? `${at === null ? "Escolha o horário." : `Acaba às ${clockText(at, now)}.`} Pausar não muda essa hora: só sobra menos tempo.`
                    : kind === "played"
                      ? `${minutes === null ? "Informe quanto o grupo joga." : `São ${timeText(minutes)} de jogo.`} Pausar empurra o término.`
                      : "Sem limite, o Escudo mostra os tempos e não avisa a hora do clímax."}
            </p>
        </div>
    )
}

function SceneRow({ row, climax, settings, set }: { row: PaceRow; climax: boolean; settings: PaceSettings; set: ((next: PaceSettings) => void) | null }) {
    const id = useId()
    const reserve = (minutes: number | null) => {
        const { [row.id]: _, ...rest } = settings.reserves
        set!({ ...settings, reserves: minutes === null ? rest : { ...rest, [row.id]: minutes } })
    }
    return (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/10 py-2 first:border-t-0">
            <div className="min-w-0 flex-1 basis-40">
                <p className="break-words text-white">{row.title}</p>
                <p className="text-xs tabular-nums text-white/60">{[climax && "Clímax", !row.required && "Opcional", rowText(row) ?? "Sem estimativa"].filter(Boolean).join(" · ")}</p>
            </div>
            {set && !row.resolved && <MinutesField id={id} name={`Minutos reservados para ${row.title}`} value={row.reserve} {...L.reserve} empty="Reserva" onChange={reserve} />}
        </li>
    )
}

/** Os ajustes e o previsto e o real de cada cena. `set` nulo: só leitura. */
export function PacingPanel({ id, settings, pacing, suggested, set }: { id: string; settings: PaceSettings; pacing: PaceReading; /** A cena que o app sugere como clímax. */ suggested: string | null; set: ((next: PaceSettings) => void) | null }) {
    const field = useId()
    const { rows, time, withOptional, now } = pacing
    const climax = rows.some((row) => row.id === settings.climax) ? settings.climax! : NO_CLIMAX
    const others = [
        ...(time.idle >= MINUTE ? [`Sem cena em jogo: ${playedText(time.idle)}`] : []),
        ...(time.unknown >= MINUTE ? [`Antes de o ritmo existir: ${playedText(time.unknown)}, sem saber em que cena`] : []),
    ]
    return (
        <div id={id} role="group" aria-label="Duração" className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
            {set && (
                <>
                    <EndField settings={settings} pacing={pacing} set={set} />
                    {rows.length > 0 && (
                        <div className="space-y-1">
                            <span className="flex items-center gap-1.5 text-xs font-medium text-white">
                                Guardar tempo para o clímax
                                {climax === suggested && <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] font-normal text-white/70">Sugestão</span>}
                            </span>
                            <Select value={climax} onValueChange={(value) => set({ ...settings, climax: value === NO_CLIMAX ? null : value })}>
                                <SelectTrigger aria-label="Cena do clímax">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={NO_CLIMAX}>Nenhuma cena</SelectItem>
                                    {rows.map((row) => (
                                        <SelectItem key={row.id} value={row.id}>
                                            {row.title}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                    <MinutesField id={`${field}-epilogue`} label="Epílogo" value={settings.epilogue} {...L.epilogue} onChange={(minutes) => set({ ...settings, epilogue: minutes ?? 0 })} />
                </>
            )}
            {withOptional && <p className="text-xs">Com as cenas opcionais: {projectionText(withOptional, now).replace(/^./, (letter) => letter.toLowerCase())}.</p>}
            {rows.length > 0 && (
                <div className="space-y-1">
                    <h4 className="text-xs font-medium text-white">Tempo por cena</h4>
                    {set && <p className="text-xs text-white/60">A reserva vale no lugar da estimativa e também é protegida pelo aviso.</p>}
                    <ul aria-label="Tempo por cena">
                        {rows.map((row) => (
                            <SceneRow key={row.id} row={row} climax={row.id === settings.climax} settings={settings} set={set} />
                        ))}
                    </ul>
                </div>
            )}
            {others.map((text) => (
                <p key={text} className="text-xs text-white/60">
                    {text}.
                </p>
            ))}
            {set && (
                <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => set({ ...settings, on: false })}>
                    Parar de acompanhar
                </Button>
            )}
        </div>
    )
}

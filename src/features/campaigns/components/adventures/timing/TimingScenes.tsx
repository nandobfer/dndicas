"use client"

import { useId, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { timeText } from "../../../session-prep/timing"
import { encounterStats, excessOf, isComparable, sceneStats, type Comparison } from "../../../timing/compare"
import type { TimingDto, TimingScene, TimingSession } from "../../../timing/types"
import { apartReason, apartText, count, encounterText, frequencyText, nightText, noSuggestionText, runName, signedText, spentText, versionNote } from "../../../timing/view"

function Fold({ title, label, open: first, children }: { title: ReactNode; label?: string; open: boolean; children: ReactNode }) {
    const id = useId()
    const [open, show] = useState(first)
    return (
        <>
            <button type="button" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => show(!open)} className="flex w-full items-center gap-2 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-9">
                <ChevronDown className={cn("size-4 shrink-0 text-white/60 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} aria-hidden />
                {title}
            </button>
            <div id={id} hidden={!open}>
                {open && children}
            </div>
        </>
    )
}

export function Bottlenecks({ rows }: { rows: Comparison["bottlenecks"] }) {
    if (!rows.length) return null
    return (
        <section aria-label="Onde o tempo passa do previsto" className="space-y-2">
            <h3 className="text-sm font-semibold text-white">Onde o tempo passa do previsto</h3>
            <ol className="space-y-1 text-sm">
                {rows.map(({ scene, stats }) => (
                    <li key={scene.id} className="flex flex-wrap justify-between gap-x-3 rounded-lg bg-amber-400/10 px-3 py-2">
                        <span className="min-w-0 break-words text-white">{scene.title}</span>
                        <span className="text-amber-200">
                            {signedText(stats.excess!)} em {count(stats.planned, "execução", "execuções")}
                        </span>
                    </li>
                ))}
            </ol>
        </section>
    )
}

function SceneRow({ scene, runs, without }: { scene: TimingScene; runs: TimingDto["runs"]; without: ReadonlySet<string> }) {
    const stats = sceneStats(scene, without)
    const { counted, median, range, apart, revised, suggestion } = stats
    const often = frequencyText(stats)
    const played = scene.samples.filter((sample) => sample.state !== "unplayed" && !without.has(sample.run))
    return (
        <li className="space-y-1 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="min-w-0 break-words font-medium text-white">
                    {scene.title}
                    {!scene.required && <span className="font-normal text-white/60"> · se der tempo</span>}
                </p>
                <p className="text-white/80">
                    {scene.minutes === null ? "Sem estimativa" : `Prevista: ${timeText(scene.minutes)}`}
                    {median !== null && ` · de mesa: ${spentText(median)}`}
                </p>
            </div>
            {counted.length > 0 && (
                <p className="text-white/70">
                    {counted.length > 1 ? `Mediana de ${count(counted.length, "execução", "execuções")}, de ${spentText(range!.min)} a ${spentText(range!.max)}` : "Uma execução só"}
                    {revised > 0 && ` · texto revisado desde ${count(revised, "execução", "execuções")}`}
                </p>
            )}
            {often && <p className="text-white/70 first-letter:uppercase">{often}</p>}
            {suggestion === null && <p className="text-xs text-white/60">{noSuggestionText(stats)}</p>}
            {apart.length > 0 && <p className="text-xs text-white/60">Fora da conta: {apartText(stats)}.</p>}
            {scene.encounters.map((encounter) => {
                const fights = encounterStats(encounter, without)
                return (
                    fights && (
                        <p key={encounter.id} className="text-xs text-white/60">
                            Encontro “{encounter.title}”, {encounterText(fights)}. A estimativa dele vem das fichas e não muda aqui.
                        </p>
                    )
                )
            })}
            {played.length > 0 && (
                <Fold open={false} label={`Ver cada execução de “${scene.title}”`} title={<span className="text-xs text-white/60">Ver cada execução</span>}>
                    <ul className="space-y-1 py-1 pl-6 text-xs text-white/70">
                        {played.map((sample) => {
                            const excess = excessOf(sample)
                            const note = isComparable(sample) ? versionNote(sample) : `fora da conta: ${apartReason(sample)}`
                            return (
                                <li key={sample.run}>
                                    {runName(runs, sample.run)}: {[sample.played > 0 && spentText(sample.played), sample.played > 0 && excess !== null && `${signedText(excess)} em relação aos ${timeText(sample.planned!)} previstos`, sample.visits > 1 && `${spentText(sample.played - sample.first)} em revisitas`, note].filter(Boolean).join(" · ")}
                                </li>
                            )
                        })}
                    </ul>
                </Fold>
            )}
        </li>
    )
}

/** Em qual noite o tempo saiu do previsto, e qual parou no meio. */
function SessionNights({ session, runs, without }: { session: TimingSession; runs: TimingDto["runs"]; without: ReadonlySet<string> }) {
    const nights = session.nights.filter((night) => !without.has(night.run))
    if (!nights.length) return null
    return (
        <ul aria-label={`Noites de “${session.title}”`} className="space-y-1 pt-2 text-sm text-white/70">
            {nights.map((night) => (
                <li key={`${night.run}:${night.at}`} className="break-words">
                    <span className="text-white">{runName(runs, night.run)}</span>, {nightText(night)}
                </li>
            ))}
        </ul>
    )
}

export function TimingScenes({ timing, without }: { timing: TimingDto; without: ReadonlySet<string> }) {
    return (
        <section aria-label="Cena a cena" className="space-y-3">
            <h3 className="text-sm font-semibold text-white">Cena a cena</h3>
            {timing.sessions.map((session) => (
                <div key={session.id} className="space-y-2">
                    <Fold open={session.nights.length > 0 || session.scenes.some((scene) => scene.samples.some((sample) => sample.state !== "unplayed"))} title={<span className="min-w-0 break-words text-sm text-white/80">{session.title}</span>}>
                        <SessionNights session={session} runs={timing.runs} without={without} />
                        <ul aria-label={`Cenas de “${session.title}”`} className="space-y-2 pt-2">
                            {session.scenes.map((scene) => (
                                <SceneRow key={scene.id} scene={scene} runs={timing.runs} without={without} />
                            ))}
                        </ul>
                    </Fold>
                </div>
            ))}
        </section>
    )
}

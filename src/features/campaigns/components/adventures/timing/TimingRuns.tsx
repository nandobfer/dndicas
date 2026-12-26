"use client"

import { runTotal, type Comparison } from "../../../timing/compare"
import type { TimingDto, TimingRun } from "../../../timing/types"
import { count, periodText, runName, signedText, spentText } from "../../../timing/view"
import { CheckboxField } from "../../CheckboxField"

function Fact({ label, children }: { label: string; children: string }) {
    return (
        <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <dt className="text-xs text-white/60">{label}</dt>
            <dd className="mt-0.5 break-words text-sm font-medium text-white">{children}</dd>
        </div>
    )
}

/** Amostra, período, cobertura e o tempo da aventura inteira. */
export function TimingFacts({ timing: { runs }, comparison, without }: { timing: TimingDto; comparison: Comparison; without: ReadonlySet<string> }) {
    const { total, complete, covered, scenes, runs: totals } = comparison
    const used = runs.filter((run) => !without.has(run.key))
    return (
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Amostra">{`${totals.filter((run) => run.scenes > 0).length} de ${count(runs.length, "execução", "execuções")}`}</Fact>
            <Fact label="Período">{periodText(used) || "Nenhuma execução marcada"}</Fact>
            <Fact label="Cobertura">{`${covered} de ${count(scenes, "cena", "cenas")}`}</Fact>
            <Fact label="Aventura inteira">{total === null ? "Sem execução completa" : `${spentText(total)} em ${count(complete, "execução completa", "execuções completas")}`}</Fact>
        </dl>
    )
}

/** O que a linha do tempo tem e não é de nenhuma cena daqui. */
const restOf = ({ idle, unknown, elsewhere, unmeasured }: TimingRun) =>
    [
        idle > 0 && `${spentText(idle)} sem cena em jogo`,
        unknown > 0 && `${spentText(unknown)} sem dizer a cena`,
        elsewhere > 0 && `${count(elsewhere, "cena jogada", "cenas jogadas")} fora deste plano`,
        unmeasured > 0 && `${count(unmeasured, "sessão", "sessões")} sem medição`,
    ].filter((part): part is string => !!part)

/** Cada execução pode sair da conta: uma noite atípica não precisa pesar. */
export function TimingRuns({ timing, without, include }: { timing: TimingDto; without: ReadonlySet<string>; include: (run: string, on: boolean) => void }) {
    const scenes = timing.sessions.flatMap((session) => session.scenes)
    return (
        <section aria-label="Execuções" className="space-y-2">
            <h3 className="text-sm font-semibold text-white">Execuções</h3>
            <ul className="space-y-2">
                {timing.runs.map((run) => {
                    const { complete, scenes: measured, played, against } = runTotal(scenes, run.key)
                    const rest = restOf(run)
                    return (
                        <li key={run.key} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                            <CheckboxField checked={!without.has(run.key)} onChange={(on) => include(run.key, on)} className="items-start" boxClassName="mt-0.5" label={`Usar a ${runName(timing.runs, run.key).toLowerCase()}`}>
                                <span className="font-medium text-white">{runName(timing.runs, run.key)}</span>{" "}
                                <span className="text-white/60">
                                    {periodText([run])} · {count(run.nights, "sessão", "sessões")}
                                </span>
                                <span className="block text-white/80">
                                    {measured ? `${spentText(played)} ${complete ? "do começo ao fim" : `na soma de ${count(measured, "cena medida", "cenas medidas")}`}` : "Nenhuma cena comparável"}
                                    {against && ` · ${signedText(against.played - against.planned)} em relação aos ${spentText(against.planned)} previstos`}
                                </span>
                                {rest.length > 0 && <span className="block text-xs text-white/60">Fora da conta: {rest.join(" · ")}</span>}
                            </CheckboxField>
                        </li>
                    )
                })}
            </ul>
        </section>
    )
}

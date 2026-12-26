"use client"

import { BookCopy, Lock } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { PLAN_LIMITS } from "../../../plan/constants"
import { timeText, timingWarning, type PrepTiming } from "../../../session-prep/timing"
import { ROUTE_LABELS } from "../../../session-routes/constants"
import { sessionTiming, type Suggestion } from "../../../timing/compare"
import type { TimingDto, TimingSession } from "../../../timing/types"
import { count, reasonText, ROUTE_NOTE } from "../../../timing/view"
import { CheckboxField } from "../../CheckboxField"
import { DurationBar } from "../../preparation/chapters/SessionBoard"
import { NumberField } from "../PartyFields"

export interface Choice extends Suggestion {
    picked: boolean
    /** O que será gravado: a sugestão ou o que o mestre escreveu. */
    next: number
}

const Bar = ({ required, optional, target, slack }: PrepTiming) => (target ? <DurationBar minutes={required} optional={optional} target={target - (slack ?? 0)} slack={slack} /> : null)

/** Como a sessão fica se o mestre aplicar o que está marcado. */
function SessionEffect({ session, oneShot, choices }: { session: TimingSession; oneShot: boolean; choices: readonly Choice[] }) {
    const before = sessionTiming(session, oneShot)
    const after = sessionTiming(session, oneShot, new Map(choices.flatMap(({ picked, scene, next }) => (picked ? [[scene.id, next] as const] : []))))
    const warning = timingWarning(after)
    return (
        <div className="space-y-1 text-xs text-white/70">
            <p>
                A sessão passa de {timeText(before.required + before.optional)} para {timeText(after.required + after.optional)}
                {after.missing > 0 && `, sem contar ${count(after.missing, "cena sem duração", "cenas sem duração")}`}.
            </p>
            <Bar {...after} />
            {warning && <p className="text-amber-200">{warning}</p>}
            {session.route && <p>Ela segue o caminho {ROUTE_LABELS[session.route]}; a soma aqui é a do roteiro como ele é.</p>}
        </div>
    )
}

/** Revisar antes de aplicar: de, para e por quê. Nada muda até o mestre aplicar. */
export function TimingReview({ timing, choices, disabled, pick, setMinutes }: { timing: TimingDto; choices: readonly Choice[]; disabled: boolean; pick: (scene: string, on: boolean) => void; setMinutes: (scene: string, minutes: number) => void }) {
    return (
        <div className="space-y-4">
            <p className="text-sm text-white/70">Só a duração das cenas marcadas muda, e só no que ainda vai ser jogado. O roteiro de agora fica guardado nas versões da sessão.</p>
            {timing.sessions.map((session) => {
                const rows = choices.filter((choice) => choice.session.id === session.id)
                return (
                    rows.length > 0 && (
                        <section key={session.id} aria-label={session.title} className="space-y-2">
                            <h3 className="break-words text-sm font-semibold text-white">{session.title}</h3>
                            <ul className="space-y-2">
                                {rows.map(({ scene, stats, picked, next, minutes }) => (
                                    <li key={scene.id} className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 sm:flex-row sm:items-start">
                                        <CheckboxField checked={picked} disabled={disabled} onChange={(on) => pick(scene.id, on)} label={`Aplicar a “${scene.title}”`} className="min-w-0 flex-1 items-start" boxClassName="mt-0.5">
                                            <span className="break-words font-medium text-white">{scene.title}</span>
                                            <span className="block text-white/80">
                                                {scene.minutes === null ? "Sem estimativa" : timeText(scene.minutes)} → {timeText(next)}
                                                {next !== minutes && <span className="text-white/60"> (sugerido: {timeText(minutes)})</span>}
                                            </span>
                                            <span className="block text-xs text-white/60">{reasonText(stats, scene.minutes)}</span>
                                            {scene.locked && (
                                                <span className="flex items-center gap-1 text-xs text-amber-200">
                                                    <Lock className="size-3 shrink-0" aria-hidden /> Você travou esta duração. Marque para mudá-la mesmo assim.
                                                </span>
                                            )}
                                        </CheckboxField>
                                        <fieldset disabled={disabled} className="shrink-0 sm:w-36">
                                            <legend className="sr-only">Nova duração de “{scene.title}”</legend>
                                            {/* O campo guarda o que está sendo digitado: recomeça quando a sugestão muda. */}
                                            <NumberField key={minutes} label="Minutos" max={PLAN_LIMITS.minutes} value={next} onChange={(value) => setMinutes(scene.id, value)} />
                                        </fieldset>
                                    </li>
                                ))}
                            </ul>
                            <SessionEffect session={session} oneShot={timing.oneShot} choices={rows} />
                        </section>
                    )
                )
            })}
            <p className="text-xs text-white/60">{ROUTE_NOTE}</p>
        </div>
    )
}

/** Aqui não há mais o que mudar: onde estas durações ainda servem. */
export function TimingTargets({ timing: { targets, canEdit, kind }, go, save }: { timing: TimingDto; go: (campaignId: string) => void; save: () => void }) {
    return (
        <section aria-label="Onde usar estas durações" className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
            <p>{canEdit ? "Todas as cenas daqui já foram jogadas" : "O que está arquivado não muda"}. {targets.length ? "Escolha onde rever as estimativas:" : kind === "adventure" ? "Crie uma campanha com esta aventura e reveja as estimativas nela." : "Guarde a preparação como aventura para rever as estimativas antes da próxima mesa."}</p>
            <div className="flex flex-wrap gap-2">
                {targets.map((target) => (
                    <Button key={target.id} type="button" size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" onClick={() => go(target.id)}>
                        {target.kind === "adventure" ? "Aventura" : "Campanha"} “{target.name}” · {count(target.scenes, "cena por jogar", "cenas por jogar")}
                    </Button>
                ))}
                {!targets.length && kind === "campaign" && (
                    <Button type="button" size="sm" onClick={save}>
                        <BookCopy aria-hidden /> Salvar como aventura
                    </Button>
                )}
            </div>
        </section>
    )
}

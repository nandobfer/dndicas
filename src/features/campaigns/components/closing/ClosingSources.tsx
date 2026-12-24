"use client"

import { useId, type ReactNode } from "react"
import { Disc, ListChecks, NotebookPen, Users } from "lucide-react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { CLOSING_LIMITS } from "../../play/closing"
import type { ClosingInput } from "../../play/closing-schema"
import { SCENE_MARK_LABELS } from "../../play/constants"
import type { ClosingDto } from "../../play/dto"
import { CheckboxField } from "../CheckboxField"
import { ElapsedField } from "./ElapsedField"
import { shortDate } from "../preparation/materials/materials-ui"
import { WindowSection } from "../window"

export const dateOf = (at: number) => shortDate(new Date(at).toISOString())

type Finished = "yes" | "no" | "later"
const FINISHED: { value: Finished; label: string }[] = [
    { value: "yes", label: "A sessão terminou" },
    { value: "no", label: "Continua outro dia" },
    { value: "later", label: "Decidir depois" },
]
const finishedOf = (value: boolean | null): Finished => (value === null ? "later" : value ? "yes" : "no")

export function FinishedField({ value, onChange, disabled }: { value: boolean | null; onChange: (value: boolean | null) => void; disabled?: boolean }) {
    return (
        <div className="space-y-1.5">
            <OptionTabs aria-label="A sessão planejada terminou?" options={FINISHED} value={finishedOf(value)} disabled={disabled} onChange={(next) => onChange(next === "later" ? null : next === "yes")} />
            {value === false && <p className="text-xs text-white/60">Ela continua em aberto na linha do tempo, com o que já aconteceu marcado na revisão.</p>}
        </div>
    )
}

export function SummaryField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
    const id = useId()
    return (
        <div className="space-y-1.5 text-sm">
            <label htmlFor={id} className="block font-semibold text-white">
                O que aconteceu, nas suas palavras
            </label>
            <Textarea id={id} rows={6} value={value} disabled={disabled} maxLength={CLOSING_LIMITS.summary} aria-describedby={`${id}-help`} placeholder="Ex.: O grupo salvou a irmã Vela e aceitou levar a carta ao duque." onChange={(event) => onChange(event.target.value)} />
            <p id={`${id}-help`} className="text-xs text-white/60">
                Opcional. Vale como fonte, inclusive sem gravação. Separe cada acontecimento em um parágrafo.
            </p>
        </div>
    )
}

function Choice({ checked, onChange, disabled, label, children }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label: string; children: ReactNode }) {
    return (
        <li>
            <CheckboxField className="items-start rounded-md hover:bg-white/5" boxClassName="mt-2" labelClassName="min-h-9 flex-1 break-words py-1.5 text-white/80 pointer-coarse:min-h-11" checked={checked} disabled={disabled} label={label} onChange={onChange}>
                {children}
            </CheckboxField>
        </li>
    )
}
const toggled = (list: string[], id: string, on: boolean) => (on ? [...list.filter((row) => row !== id), id] : list.filter((row) => row !== id))

/** O que a análise vai ler: cenas e gravações como estão, e os textos que o mestre escolhe. */
export function ClosingSources({ dto, value, onChange, disabled }: { dto: ClosingDto; value: ClosingInput; onChange: (value: ClosingInput) => void; disabled?: boolean }) {
    const facts = dto.notes.filter((note) => note.kind === "fact")
    const notes = dto.notes.filter((note) => note.kind === "note")
    const set = (change: Partial<ClosingInput>) => onChange({ ...value, ...change })
    return (
        <>
            {dto.play.sessionId !== null && <FinishedField value={value.finished} disabled={disabled} onChange={(finished) => set({ finished })} />}
            <SummaryField value={value.summary} disabled={disabled} onChange={(summary) => set({ summary })} />
            <ElapsedField value={value.elapsed ?? null} disabled={disabled} onChange={(elapsed) => set({ elapsed })} />
            {dto.scenes.length > 0 && (
                <WindowSection title="Cenas do roteiro" Icon={ListChecks}>
                    <ul className="space-y-1 text-sm">
                        {dto.scenes.map((scene) => (
                            <li key={scene.id} className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 break-words text-white/80">{scene.title}</span>
                                <span className="shrink-0 text-xs text-white/60">{scene.mark ? SCENE_MARK_LABELS[scene.mark] : "Sem marca"}</span>
                            </li>
                        ))}
                    </ul>
                </WindowSection>
            )}
            <WindowSection title="Gravações" Icon={Disc}>
                {dto.recordings.length ? (
                    <ul className="space-y-1 text-sm text-white/80">
                        {dto.recordings.map((recording) => (
                            <li key={recording.id}>
                                {dateOf(recording.startedAt)}
                                {!recording.endedAt && <span className="text-red-300"> · em andamento</span>}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-white/60">Nenhuma. A revisão usa o que você escreveu.</p>
                )}
            </WindowSection>
            {facts.length > 0 && (
                <WindowSection title="Fatos registrados" Icon={NotebookPen}>
                    <p className="text-xs text-white/60">Comprovam o que aconteceu. Desmarque os que não devem entrar.</p>
                    <ul>
                        {facts.map((note) => (
                            <Choice key={note.id} label={`Usar o fato: ${note.text.slice(0, 80)}`} checked={!value.without.includes(note.id)} disabled={disabled} onChange={(on) => set({ without: toggled(value.without, note.id, !on) })}>
                                {note.text}
                            </Choice>
                        ))}
                    </ul>
                </WindowSection>
            )}
            {notes.length > 0 && (
                <WindowSection title="Anotações do Escudo" Icon={NotebookPen}>
                    <p className="text-xs text-white/60">Só dão contexto e nunca comprovam um fato. O que vier delas aparece com um alerta na revisão.</p>
                    <ul>
                        {notes.map((note) => (
                            <Choice key={note.id} label={`Usar a anotação: ${note.text.slice(0, 80)}`} checked={value.notes.includes(note.id)} disabled={disabled} onChange={(on) => set({ notes: toggled(value.notes, note.id, on) })}>
                                {note.text}
                            </Choice>
                        ))}
                    </ul>
                </WindowSection>
            )}
            {dto.journal.length > 0 && (
                <details className="text-sm">
                    <summary className="min-h-9 cursor-pointer rounded-md py-1.5 text-white/70 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        Notas do diário{value.shared.length > 0 && ` · ${value.shared.length} em uso`}
                    </summary>
                    <p className="flex items-start gap-1.5 pt-1 text-xs text-white/60">
                        <Users className="mt-0.5 size-3.5 shrink-0" aria-hidden /> As suas e as que os jogadores compartilharam com você. O texto delas nunca é citado a outros jogadores.
                    </p>
                    <ul className="max-h-60 overflow-y-auto">
                        {dto.journal.map((note) => {
                            const on = value.shared.includes(note.id)
                            return (
                                <Choice key={note.id} label={`Usar a nota: ${note.title || note.excerpt.slice(0, 80)}`} checked={on} disabled={disabled || (!on && value.shared.length >= CLOSING_LIMITS.shared)} onChange={(next) => set({ shared: toggled(value.shared, note.id, next) })}>
                                    <span className="font-medium text-white">{note.title || "Sem título"}</span>
                                    <span className="text-xs text-white/50"> · {note.author ? `de ${note.author}` : "sua"}</span>
                                    {note.excerpt && <span className="line-clamp-2 text-xs text-white/60">{note.excerpt}</span>}
                                </Choice>
                            )
                        })}
                    </ul>
                </details>
            )}
        </>
    )
}

"use client"

import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { DatePicker } from "@/components/ui/opex/date-picker"
import { Input } from "@/components/ui/opex/input"
import { TimePicker } from "@/components/ui/opex/time-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { useCampaignJournalRecordings } from "../../hooks/useCampaignJournal"
import { usePlays } from "../../hooks/useCampaignPlay"
import { useClosingActions } from "../../hooks/useSessionClosing"
import { CLOSING_LIMITS } from "../../play/closing"
import type { ClosingDto } from "../../play/dto"
import { clockOf, dayOf, periodOf } from "../../play/period"
import { CheckboxField } from "../CheckboxField"
import { DialogActions, FormError, GuardedModal, ReviewStep } from "./ClosingDialog"
import { ElapsedField } from "./ElapsedField"
import { dateOf, FinishedField, SummaryField } from "./ClosingSources"

const NO_PLAN = "none"
/** Gravação que já existe e ainda não pertence a uma partida: preenche a data e entra escolhida. */
export type RegisterStart = { recordingId: string; startedAt: number; endedAt: number }

function initial(from?: RegisterStart) {
    return {
        session: NO_PLAN,
        title: "",
        day: from ? dayOf(from.startedAt) : "",
        start: from ? clockOf(from.startedAt) : "20:00",
        end: from ? clockOf(from.endedAt) : "23:00",
        recordings: from ? [from.recordingId] : ([] as string[]),
        summary: "",
        finished: null as boolean | null,
        elapsed: null as number | null,
    }
}

/** Sessão jogada sem o Escudo, sem gravação ou em outro dia (DND-132). */
export function RegisterPlayDialog({ campaignId, from, onClose }: { campaignId: string; from?: RegisterStart; onClose: () => void }) {
    const id = useId()
    const plays = usePlays(campaignId)
    const recorded = useCampaignJournalRecordings(campaignId, true)
    const actions = useClosingActions(campaignId)
    const [form, setForm] = useState(() => initial(from))
    const [done, setDone] = useState<ClosingDto | null>(null)
    const set = (change: Partial<typeof form>) => setForm((now) => ({ ...now, ...change }))
    const planned = form.session !== NO_PLAN
    const period = periodOf(form.day, form.start, form.end)
    const found = recorded.data?.pages.flatMap((page) => page.items).filter((recording) => recording.endedAt) ?? []
    const recordings = from && !found.some((recording) => recording.id === from.recordingId) ? [{ id: from.recordingId, startedAt: from.startedAt }, ...found] : found
    const problem = !planned && !form.title.trim() ? "Dê um título à sessão." : !period ? "Escolha o dia da sessão." : period.future ? "Escolha uma data que já passou." : null
    const send = () => {
        if (problem || !period) return
        actions.mutate(
            { type: "register", input: { sessionId: planned ? form.session : null, title: form.title.trim(), startedAt: period.startedAt, endedAt: period.endedAt, recordings: form.recordings, summary: form.summary.trim(), finished: planned ? form.finished : null, elapsed: form.elapsed ?? undefined } },
            { onSuccess: (dto) => setDone(dto as ClosingDto) },
        )
    }
    return (
        <GuardedModal title="Registrar sessão" description="Para uma sessão jogada sem o Escudo ou sem gravação. Só você vê." dirty={!done && JSON.stringify(form) !== JSON.stringify(initial(from))} busy={actions.isPending} onClose={onClose}>
            {(close) =>
                done ? (
                    <ReviewStep campaignId={campaignId} dto={done} ended onClose={onClose} />
                ) : (
                    <form
                        className="space-y-4 text-sm"
                        onSubmit={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            send()
                        }}
                    >
                        <div className="space-y-1.5">
                            <span className="block font-semibold text-white">Sessão do plano</span>
                            <Select value={form.session} onValueChange={(session) => set({ session })}>
                                <SelectTrigger aria-label="Sessão do plano">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={NO_PLAN}>Não estava no plano</SelectItem>
                                    {plays.data?.sessions.map((session) => (
                                        <SelectItem key={session.id} value={session.id}>
                                            {[session.title, session.chapter.title].filter(Boolean).join(" · ")}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {plays.isError && <p className="text-xs text-amber-200">Não foi possível carregar as sessões do plano. Você pode ligar a sessão a uma delas depois.</p>}
                        </div>
                        <div className="space-y-1.5">
                            <label htmlFor={`${id}-title`} className="block font-semibold text-white">
                                Título{planned && <span className="font-normal text-white/60"> (opcional)</span>}
                            </label>
                            <Input id={`${id}-title`} value={form.title} maxLength={CLOSING_LIMITS.title} placeholder={planned ? "Usa o título da sessão do plano" : "Ex.: A noite na taverna"} onChange={(event) => set({ title: event.target.value })} />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="col-span-2 space-y-1.5">
                                <label htmlFor={`${id}-day`} className="block font-semibold text-white">
                                    Dia
                                </label>
                                <DatePicker id={`${id}-day`} value={form.day} toDate={new Date()} disabled={{ after: new Date() }} onChange={(day) => set({ day })} />
                            </div>
                            <div className="space-y-1.5">
                                <span className="block font-semibold text-white">Começo</span>
                                <TimePicker aria-label="Começo" value={form.start} onChange={(start) => set({ start })} />
                            </div>
                            <div className="space-y-1.5">
                                <span className="block font-semibold text-white">Fim</span>
                                <TimePicker aria-label="Fim" value={form.end} onChange={(end) => set({ end })} />
                            </div>
                        </div>
                        {period?.overnight && <p className="text-xs text-white/60">Terminou no dia seguinte.</p>}
                        {planned && <FinishedField value={form.finished} onChange={(finished) => set({ finished })} />}
                        <SummaryField value={form.summary} onChange={(summary) => set({ summary })} />
                        <ElapsedField value={form.elapsed} onChange={(elapsed) => set({ elapsed })} />
                        {recordings.length > 0 && (
                            <fieldset className="space-y-1">
                                <legend className="block font-semibold text-white">Gravações desta sessão</legend>
                                <ul className="max-h-48 overflow-y-auto">
                                    {recordings.map((recording) => (
                                        <li key={recording.id}>
                                            <CheckboxField
                                                className="rounded-md hover:bg-white/5"
                                                labelClassName="flex min-h-9 flex-1 items-center py-1 text-white/80 pointer-coarse:min-h-11"
                                                checked={form.recordings.includes(recording.id)}
                                                label={`Gravação de ${dateOf(recording.startedAt)}`}
                                                onChange={(on) => set({ recordings: on ? [...form.recordings, recording.id] : form.recordings.filter((row) => row !== recording.id) })}
                                            >
                                                {dateOf(recording.startedAt)}
                                            </CheckboxField>
                                        </li>
                                    ))}
                                </ul>
                                {recorded.hasNextPage && (
                                    <Button type="button" size="sm" variant="ghost" disabled={recorded.isFetchingNextPage} onClick={() => void recorded.fetchNextPage()}>
                                        Mostrar mais antigas
                                    </Button>
                                )}
                            </fieldset>
                        )}
                        {actions.isError && (
                            <FormError>
                                <p>{apiErrorMessage(actions.error, "Não foi possível registrar.")} O que você escreveu continua aqui.</p>
                            </FormError>
                        )}
                        <DialogActions>
                            {problem && <p className="mr-auto self-center text-xs text-white/60">{problem}</p>}
                            <Button type="button" variant="ghost" disabled={actions.isPending} onClick={close}>
                                Cancelar
                            </Button>
                            <Button type="submit" disabled={actions.isPending || problem !== null}>
                                {actions.isPending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Registrar sessão
                            </Button>
                        </DialogActions>
                    </form>
                )
            }
        </GuardedModal>
    )
}

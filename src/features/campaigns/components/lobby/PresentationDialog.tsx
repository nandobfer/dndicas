"use client"

import { useId, useRef, useState } from "react"
import { Loader2, Megaphone, Sparkles, Square } from "lucide-react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { playTimeText } from "../../format/view"
import type { Outcome, PresentationState } from "../../hooks/useCampaignPresentation"
import { PRESENTATION_FACT_LABELS, PRESENTATION_FACTS, PRESENTATION_LIMITS, type PresentationFact } from "../../presentation/constants"
import type { PresentationDraft } from "../../presentation/schema"
import type { MasterPresentation, PresentationForecast } from "../../presentation/types"
import { presentationOf, sameDraft } from "../../presentation/view"
import { CheckboxField } from "../CheckboxField"
import { AdventurePresentation } from "./AdventurePresentation"
import { useUpdateHold } from "@/features/desktop/update-activity"

const notice = "rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
const factValue = (fact: PresentationFact, { level, players, ...time }: PresentationForecast) => (fact === "duration" ? playTimeText(time) : fact === "level" ? level && `nível ${level}` : players && String(players))

/** O que a pessoa digitou aqui, sobre a revisão que ela via. */
interface Edit {
    draft: PresentationDraft
    base: number
}
type Question = { kind: "discard" | "withdraw" } | { kind: "exposure"; names: string[]; stamp: string; revision: number }

/** O mestre escreve, pede ajuda à IA, vê como o grupo vai ler e publica. Nada sai daqui sem a publicação. */
export function PresentationDialog({ state, master, close }: { state: PresentationState; master: MasterPresentation; close: () => void }) {
    const id = useId()
    const [edit, setEdit] = useState<Edit | null>(null)
    /** O que está na tela agora: os pedidos demoram, e a pessoa continua escrevendo. */
    const latest = useRef<Edit | null>(null)
    const write = (next: Edit | null) => {
        latest.current = next
        setEdit(next)
    }
    const [problem, tell] = useState<string | null>(null)
    const [conflict, setConflict] = useState(false)
    const [question, ask] = useState<Question | null>(null)
    const { busy, published } = state
    const { generation, suggestion, unavailable, forecast } = master
    const draft = edit?.draft ?? master.draft
    const dirty = !!edit && !sameDraft(edit.draft, master.draft)
    useUpdateHold("editing", dirty || busy)
    const preview = presentationOf(draft, forecast)
    const offered = !generation && suggestion && (suggestion.synopsis !== draft.synopsis.trim() || suggestion.style !== draft.style.trim()) ? suggestion : null
    const change = (part: Partial<PresentationDraft>) => write({ draft: { ...draft, ...part }, base: edit?.base ?? master.revision })
    const leave = () => (busy ? undefined : dirty ? ask({ kind: "discard" }) : close())

    function settle(outcome: Outcome) {
        if (outcome.ok) return true
        if (outcome.refusal.conflict) setConflict(true)
        else tell(outcome.refusal.message)
        return false
    }
    /** Grava o que falta. Devolve a revisão salva, ou nulo quando não deu: o texto continua na tela. */
    async function save(base?: number): Promise<number | null> {
        tell(null)
        if (!edit || !dirty) return master.revision
        const from = base ?? edit.base
        const outcome = await state.save(edit.draft, from)
        if (!settle(outcome)) return null
        // A revisão deste salvamento, e não a da leitura que veio junto: ela já pode ser de outra janela, que a pessoa ainda não viu.
        const revision = (outcome.ok && outcome.saved) || from
        setConflict(false)
        // O que foi escrito depois do envio continua na tela, sobre a revisão recém-salva.
        write(latest.current && latest.current !== edit ? { draft: latest.current.draft, base: revision } : null)
        return revision
    }
    async function publish(revision: number, stamp?: string) {
        const outcome = await state.publish(revision, stamp)
        const exposure = !outcome.ok && outcome.refusal.exposure
        if (exposure) return ask({ kind: "exposure", ...exposure, revision })
        ask(null)
        if (!settle(outcome)) return
        if (!latest.current || (outcome.ok && outcome.master && sameDraft(latest.current.draft, outcome.master.draft))) return close()
        toast.info("Publicado. O que você escreveu depois ainda não foi salvo.")
    }
    async function saveAndPublish() {
        const revision = await save()
        if (revision !== null) await publish(revision)
    }
    async function suggest() {
        // O que está na tela é salvo antes: a IA nunca passa por cima do que o mestre escreveu.
        if ((await save()) !== null) settle(await state.suggest(!!suggestion))
    }
    const synopsisId = `${id}-synopsis`,
        styleId = `${id}-style`
    return (
        <>
            <GlassModal open onOpenChange={(next) => !next && leave()}>
                <GlassModalContent size="xl">
                    <div className="space-y-5">
                        <GlassModalHeader>
                            <GlassModalTitle className="flex items-center gap-2">
                                <Megaphone className="size-5 shrink-0 text-primary" aria-hidden /> Apresentar a aventura
                            </GlassModalTitle>
                            <GlassModalDescription>Quem recebe o convite e quem está no lobby lê este texto. Ele só aparece depois que você publicar.</GlassModalDescription>
                        </GlassModalHeader>

                        <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                            {generation ? (
                                <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-white/80">
                                    <Loader2 className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
                                    <span className="mr-auto min-w-0">Escrevendo uma sugestão… Você pode continuar daqui.</span>
                                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void state.stop(generation).then(settle)}>
                                        <Square aria-hidden /> Parar
                                    </Button>
                                </div>
                            ) : (
                                <div className="flex flex-wrap items-center gap-3">
                                    <Button size="sm" variant="outline" disabled={!!unavailable || busy || conflict} onClick={() => void suggest()}>
                                        <Sparkles aria-hidden /> {suggestion ? "Gerar outra sugestão" : "Sugerir com IA"}
                                    </Button>
                                    <p className="min-w-0 flex-1 basis-48 text-xs text-white/60">{unavailable ?? "A IA lê só a descrição e a história geral do plano, e evita revelar segredos. Confira antes de publicar. Pode gerar cobrança."}</p>
                                </div>
                            )}
                            {master.failure && !generation && (
                                <p role="alert" className="text-sm text-amber-200">
                                    {master.failure}
                                </p>
                            )}
                        </div>
                        {offered && (
                            <section aria-label="Sugestão da IA" className="space-y-2 rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">
                                <p className="text-xs font-semibold text-white/70">Sugestão da IA</p>
                                <p className="whitespace-pre-wrap break-words text-white/85">{offered.synopsis}</p>
                                {offered.style && <p className="break-words text-white/70">Estilo: {offered.style}</p>}
                                <Button size="sm" variant="outline" onClick={() => change({ synopsis: offered.synopsis, style: offered.style })}>
                                    Usar sugestão
                                </Button>
                            </section>
                        )}

                        <div className="space-y-1.5">
                            <label htmlFor={synopsisId} className="text-sm font-medium text-white">
                                Sinopse
                            </label>
                            <Textarea id={synopsisId} rows={7} maxLength={PRESENTATION_LIMITS.synopsis} value={draft.synopsis} aria-describedby={`${synopsisId}-count`} placeholder="Do que se trata a aventura, sem entregar segredos." onChange={(e) => change({ synopsis: e.target.value })} />
                            <p id={`${synopsisId}-count`} className="text-right text-xs tabular-nums text-white/60">
                                {draft.synopsis.length} de {PRESENTATION_LIMITS.synopsis} caracteres
                            </p>
                        </div>
                        <div className="space-y-1.5">
                            <label htmlFor={styleId} className="text-sm font-medium text-white">
                                Estilo de jogo
                            </label>
                            <Input id={styleId} maxLength={PRESENTATION_LIMITS.style} value={draft.style} placeholder="Ex.: investigação e suspense, com pouco combate" onChange={(e) => change({ style: e.target.value })} />
                        </div>
                        <fieldset className="space-y-2">
                            <legend className="mb-2 text-sm font-medium text-white">O que mostrar do previsto</legend>
                            {PRESENTATION_FACTS.map((fact) => {
                                const value = factValue(fact, forecast)
                                return (
                                    <CheckboxField key={fact} label={PRESENTATION_FACT_LABELS[fact]} checked={!!value && draft.show[fact]} disabled={!value} onChange={(checked) => change({ show: { ...draft.show, [fact]: checked === true } })}>
                                        {PRESENTATION_FACT_LABELS[fact]} <span className="text-white/60">· {value || "não informado na campanha"}</span>
                                    </CheckboxField>
                                )
                            })}
                        </fieldset>

                        <section aria-label="Como o jogador vê" className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-4">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-white/60">Como o jogador vê</h3>
                            <AdventurePresentation presentation={preview} />
                            {!preview.synopsis && <p className="text-sm text-white/60">Escreva a sinopse para poder publicar.</p>}
                        </section>

                        {master.outdated && !dirty && !master.pending && <p className={notice}>O previsto da campanha mudou depois da publicação. Publique de novo para o grupo ver os dados atuais.</p>}
                        {conflict && (
                            <div role="alert" className={`${notice} space-y-2`}>
                                <p>A apresentação mudou em outra janela. {dirty ? "O seu texto continua aqui, sem salvar." : "Confira o texto atual antes de publicar."}</p>
                                {dirty && (
                                    <details>
                                        <summary className="cursor-pointer text-xs font-semibold">Ver o texto salvo</summary>
                                        <p className="mt-2 whitespace-pre-wrap break-words">{master.draft.synopsis || "Sem sinopse."}</p>
                                    </details>
                                )}
                                <div className="flex flex-wrap justify-end gap-2">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        disabled={busy}
                                        onClick={() => {
                                            write(null)
                                            setConflict(false)
                                        }}
                                    >
                                        Usar o texto salvo
                                    </Button>
                                    {dirty && (
                                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(master.revision)}>
                                            Manter o meu texto
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )}
                        {problem && (
                            <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                                {problem}
                            </p>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2">
                            {published && (
                                <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => ask({ kind: "withdraw" })}>
                                    Retirar do convite e do lobby
                                </Button>
                            )}
                            <Button variant="outline" disabled={!dirty || busy || conflict} onClick={() => void save()}>
                                Salvar rascunho
                            </Button>
                            <Button disabled={!preview.synopsis || busy || conflict || (!!published && !dirty && !master.pending && !master.outdated)} onClick={() => void saveAndPublish()}>
                                {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} {published ? "Publicar mudanças" : "Publicar"}
                            </Button>
                        </div>
                    </div>
                </GlassModalContent>
            </GlassModal>
            {question?.kind === "discard" && <ConfirmDialog open onOpenChange={() => ask(null)} title="Descartar o que você escreveu?" description="O texto desta janela ainda não foi salvo." confirmLabel="Descartar" variant="destructive" onConfirm={close} />}
            {question?.kind === "withdraw" && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(null)}
                    title="Retirar a apresentação?"
                    description="O convite e o lobby ficam sem ela. O seu rascunho continua aqui."
                    confirmLabel="Retirar"
                    variant="destructive"
                    pending={busy}
                    onConfirm={() =>
                        void state.withdraw().then((outcome) => {
                            ask(null)
                            settle(outcome)
                        })
                    }
                />
            )}
            {question?.kind === "exposure" && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(null)}
                    title="Publicar com nomes que o grupo ainda não vê?"
                    description="O texto cita registros que estão ocultos no Diário. Publicar mostra estes nomes a quem abrir o convite."
                    items={question.names}
                    confirmLabel="Publicar assim mesmo"
                    pending={busy}
                    onConfirm={() => void publish(question.revision, question.stamp)}
                />
            )}
        </>
    )
}

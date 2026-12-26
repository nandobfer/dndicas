"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowRight, Check, Lock, LockOpen, PencilLine, RotateCcw, Save, Sparkles, TriangleAlert, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { isSheet, STRUCTURE_KIND_LABELS, STRUCTURE_LIMITS, type StructureAlert } from "../../../structure/constants"
import type { StructureItemDto, StructureRecordDto } from "../../../structure/dto"
import { ENDING_OUTCOME_LABELS } from "../../../plan/constants"
import { structureEditSchema } from "../../../structure/schema"
import type { StructureContent } from "../../../structure/types"
import { formEdit, STRUCTURE_FIELD_LABELS, titleOf } from "../../../structure/view"
import { EntryPicker } from "../../journal/EntryPicker"
import { usePreparationNavigation } from "../preparation-navigation"
import { Section } from "../timeline/timeline-ui"
import { ProposalCompare, ProposalContent, ProposalFields } from "./proposal-fields"
import { RedoDialog } from "./StructureDialogs"
import { useProposalText, useStructure } from "./structure-context"
import { TimeSection } from "./TimeSection"

const ALERTS: Record<StructureAlert, string> = {
    reference: "A IA citou algo que não existe na proposta. O trecho virou texto simples: confira e salve.",
    gone: "Este item não aparece mais nas fontes. Ele ficou porque você já tinha mexido nele.",
}
const CHANGED = "A proposta mudou enquanto você escrevia. Seu texto continua aqui: confira e salve de novo."
const notice = "flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100"
const differs = (a: StructureContent, b: StructureContent) => (Object.keys(a) as (keyof StructureContent)[]).filter((key) => key !== "time" && key !== "outcome" && JSON.stringify(a[key]) !== JSON.stringify(b[key]))

export function StatusBadge({ item }: { item: StructureItemDto }) {
    const [text, tone] = item.status === "approved" ? (item.update ? ["Atualização sugerida", "border-amber-400/40 bg-amber-500/10 text-amber-100"] : ["Aprovado", "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"]) : item.status === "rejected" ? [item.reserved ? "Reservado" : "Rejeitado", "border-white/15 text-white/50"] : isSheet(item.kind) && item.target === null ? ["Falta escolher", "border-amber-400/40 bg-amber-500/10 text-amber-100"] : ["Para revisar", "border-white/20 text-white/75"]
    return (
        <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", tone)}>
            {item.locked && <Lock className="size-3" aria-label="Bloqueado" />} {text}
        </span>
    )
}

export function TargetField({ item }: { item: StructureItemDto }) {
    const { dto, editable, actions } = useStructure()
    return <TargetChoice item={item} kindLabel={STRUCTURE_KIND_LABELS[item.kind]} records={dto.records} editable={editable} busy={actions.busy} onChoose={(target) => void actions.command({ type: "target", id: item.id, target })} hint="O texto novo é acrescentado ao registro. O que você já escreveu nele continua." />
}

/** A quem a ficha se refere: uma que já existe ou uma nova. */
export function TargetChoice({ item, kindLabel, records: all, editable, busy, onChoose, hint, title = "A quem se refere", question = "Já existe registro com este nome. Escolha para não misturar duas pessoas ou lugares." }: { item: { kind: string; target: string | null; options: readonly string[] }; kindLabel: string; records: readonly StructureRecordDto[]; editable: boolean; busy: boolean; onChoose: (target: string) => void; /** O que acontece com o registro escolhido. */ hint: string; title?: string; /** Enquanto ninguém escolheu. */ question?: string }) {
    const { campaignId } = useProposalText()
    const [other, setOther] = useState(false)
    const [wrong, setWrong] = useState(false)
    const records = item.options.flatMap((id) => all.find((record) => record.id === id) ?? [])
    const option = (target: string, title: string, detail: string) => {
        const checked = item.target === target
        return (
            <button key={target} type="button" role="radio" aria-checked={checked} disabled={!editable || busy} onClick={() => !checked && onChoose(target)} className={cn("flex min-h-11 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-60 motion-reduce:transition-none", checked ? "border-primary/60 bg-primary/15" : "border-white/10 hover:border-white/30")}>
                <span className={cn("grid size-4 shrink-0 place-items-center rounded-full border", checked ? "border-primary bg-primary text-primary-foreground" : "border-white/40")}>{checked && <Check className="size-3" aria-hidden />}</span>
                <span className="min-w-0">
                    <span className="block break-words text-sm text-white">{title}</span>
                    <span className="line-clamp-2 break-words text-xs text-white/55">{detail}</span>
                </span>
            </button>
        )
    }
    return (
        <Section title={title} hint={item.target === null ? question : item.target === "new" ? undefined : hint}>
            <div role="radiogroup" aria-label={title} className="space-y-1.5">
                {records.map((record) => option(record.id, record.title, record.excerpt ? `${JOURNAL_ENTRY_KIND_LABELS[record.kind]} · ${record.excerpt}` : `${JOURNAL_ENTRY_KIND_LABELS[record.kind]} que já existe na campanha`))}
                {option("new", `Criar ${records.length ? "outro registro" : "um registro novo"}`, "Só você vê até mudar “Quem vê”")}
            </div>
            {editable &&
                (other ? (
                    <EntryPicker
                        campaignId={campaignId}
                        value={null}
                        placeholder="Buscar o registro na campanha…"
                        onChange={(entry) => {
                            if (!entry) return
                            const fits = entry.kind === item.kind || (item.kind === "npc" && entry.kind === "character")
                            setWrong(!fits)
                            if (!fits) return
                            setOther(false)
                            onChoose(`entry:${entry.id}`)
                        }}
                    />
                ) : (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setOther(true)}>
                        É outro registro…
                    </Button>
                ))}
            {wrong && (
                <p role="alert" className="text-xs text-amber-200">
                    Escolha um registro do tipo {kindLabel}.
                </p>
            )}
        </Section>
    )
}

export function ProposalPanel({ item, focus, onClose, className }: { item: StructureItemDto; focus: boolean; onClose: () => void; className?: string }) {
    const { editable, running, run, actions, approve, drafts, setDraft } = useStructure()
    const navigation = usePreparationNavigation()
    const heading = useRef<HTMLHeadingElement>(null)
    const [error, setError] = useState<string | null>(null)
    const [redoing, setRedoing] = useState(false)
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        if (!focus) return
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "nearest" })
        // Só ao abrir o item.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const pending = item.status === "pending"
    const base = JSON.stringify(item.content)
    const draft = pending && editable ? drafts.get(item.id) : undefined
    const id = `proposal-heading-${item.id}`
    const leave = () => {
        setDraft(item.id, null)
        setError(null)
    }
    const save = async () => {
        if (!draft || saving) return
        // Outra janela mudou este item: a primeira vez só avisa, e salvar de novo é escolha dele.
        if (draft.base && draft.base !== base) {
            setDraft(item.id, { ...draft, base })
            return setError(CHANGED)
        }
        const parsed = structureEditSchema.safeParse(formEdit(draft.form, item.content))
        if (!parsed.success) {
            const issue = parsed.error.issues[0]!
            if (issue.path[0] === "title") return setError("Dê um nome ao item.")
            if (issue.code === "too_big") return setError(issue.path[0] === "segments" ? `Cada parágrafo aceita até ${STRUCTURE_LIMITS.segment.toLocaleString("pt-BR")} caracteres.` : "Há um texto ou uma lista maior do que o permitido.")
            return setError("Preencha ou remova os textos vazios.")
        }
        setError(null)
        setSaving(true)
        const result = await actions.command({ type: "edit", id: item.id, changes: parsed.data })
        setSaving(false)
        if (result === "saved") leave()
        else if (result === "conflict") {
            // O aviso já saiu: o conteúdo que chegar agora não recusa de novo.
            setDraft(item.id, { ...draft, base: "" })
            setError(CHANGED)
        }
    }
    const goTo = () => navigation?.go(item.entryId ? { area: "mundo", record: item.entryId } : { area: "linha-do-tempo", item: item.kind === "chapter" || item.kind === "milestone" ? item.id : null })
    const news = pending && item.news && item.original
    return (
        <section
            aria-labelledby={id}
            data-testid="proposal-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                onClose()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs text-white/50">{STRUCTURE_KIND_LABELS[item.kind]}</p>
                    <h3 ref={heading} id={id} tabIndex={-1} className="scroll-mt-28 break-words text-base font-semibold outline-none">
                        {titleOf(item)}
                    </h3>
                    <StatusBadge item={item} />
                </div>
                {editable && item.status !== "rejected" && (
                    <Button size="icon" variant="ghost" aria-pressed={item.locked} aria-label={item.locked ? "Desbloquear" : "Bloquear: a IA não mexe mais"} title={item.locked ? "Desbloquear" : "Bloquear: a IA não mexe mais"} disabled={actions.busy} onClick={() => void actions.command({ type: "lock", id: item.id, locked: !item.locked })}>
                        {item.locked ? <Lock className="text-primary" aria-hidden /> : <LockOpen aria-hidden />}
                    </Button>
                )}
                <Button size="icon" variant="ghost" aria-label="Fechar detalhes" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3" inert={saving}>
                {draft && draft.base && draft.base !== base && (
                    <p role="alert" className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Este item mudou depois que você começou a escrever. Seu texto continua aqui.
                    </p>
                )}
                {item.alerts.map((alert) => (
                    <p key={alert} className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {ALERTS[alert]}
                    </p>
                ))}
                {draft ? (
                    <ProposalFields
                        item={item}
                        form={draft.form}
                        picked={draft.picked}
                        onChange={(change, picked) => {
                            setError(null)
                            setDraft(item.id, { ...draft, form: { ...draft.form, ...change }, picked: picked ? [...draft.picked, picked] : draft.picked })
                        }}
                    />
                ) : (
                    <>
                        {item.update && (
                            <section aria-label="Atualização sugerida" className="space-y-3 rounded-xl border border-amber-400/25 p-3">
                                <p className="text-xs text-white/70">As fontes mudaram depois da aprovação. Confira o que muda antes de aplicar.{isSheet(item.kind) && " Se os jogadores já veem esta ficha, eles leem o texto novo na hora."}</p>
                                <ProposalCompare fields={Object.keys(item.update) as (keyof StructureContent)[]} before={item.content} after={{ ...item.content, ...item.update }} labels={["Aprovado", "Novo"]} />
                                {editable && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" disabled={actions.busy || running} onClick={() => approve([item.id])}>
                                            Aplicar
                                        </Button>
                                        <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "dismiss-update", id: item.id })}>
                                            Dispensar
                                        </Button>
                                    </div>
                                )}
                            </section>
                        )}
                        {news && (
                            <section aria-label="Versão nova da IA" className="space-y-3 rounded-xl border border-amber-400/25 p-3">
                                <p className="text-xs text-white/70">A IA escreveu uma versão nova. A sua continua valendo.</p>
                                <ProposalCompare fields={differs(item.content, news)} before={item.content} after={news} labels={["O seu", "Novo"]} />
                                {editable && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" disabled={actions.busy} onClick={() => void actions.command({ type: "edit", id: item.id, changes: {} })}>
                                            Ficar com o meu
                                        </Button>
                                        <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "revert", id: item.id })}>
                                            Usar o novo
                                        </Button>
                                    </div>
                                )}
                            </section>
                        )}
                        {pending && isSheet(item.kind) && <TargetField item={item} />}
                        {item.kind === "ending" && item.content.outcome && (
                            <Section title={STRUCTURE_FIELD_LABELS.outcome}>
                                <p className="text-sm text-white/85">{ENDING_OUTCOME_LABELS[item.content.outcome]}</p>
                            </Section>
                        )}
                        {run.oneShot && item.kind === "milestone" && item.status !== "rejected" && <TimeSection item={item} />}
                        {item.reserved && <p className={notice}>Este trecho está reservado: ficou fora da aventura, e você pode trazê-lo de volta.</p>}
                        <ProposalContent item={item} />
                        {Boolean(item.holds?.length) && (
                            <Section title="Também conta sobre" hint="Nomes lidos nos materiais que ficaram aqui, sem ficha própria.">
                                <p className="break-words text-sm text-white/75">{item.holds!.join(", ")}</p>
                            </Section>
                        )}
                        {pending && item.original && !item.news && editable && (
                            <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "revert", id: item.id })}>
                                <Undo2 aria-hidden /> Voltar ao texto da IA
                            </Button>
                        )}
                    </>
                )}
            </div>
            {draft ? (
                <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3">
                    <p role={error ? "alert" : "status"} className={cn("mr-auto text-xs", error ? "text-red-300" : "text-amber-200")}>
                        {error ?? "Alterações não salvas"}
                    </p>
                    <Button size="sm" variant="ghost" onClick={leave} disabled={saving}>
                        <Undo2 aria-hidden /> Descartar
                    </Button>
                    <Button size="sm" onClick={() => void save()} disabled={saving}>
                        <Save aria-hidden /> {saving ? "Salvando…" : "Salvar"}
                    </Button>
                </footer>
            ) : (
                <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3">
                    {pending && editable && (
                        <>
                            <Button size="sm" disabled={actions.busy || running} onClick={() => approve([item.id])}>
                                <Check aria-hidden /> Aprovar
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setDraft(item.id, { form: {}, picked: [], base })}>
                                <PencilLine aria-hidden /> Editar
                            </Button>
                            {!item.locked && (
                                <Button size="sm" variant="ghost" disabled={actions.busy || running} onClick={() => setRedoing(true)}>
                                    <Sparkles aria-hidden /> Refazer
                                </Button>
                            )}
                            <Button size="sm" variant="ghost" className="ml-auto text-red-300 hover:text-red-200" disabled={actions.busy} onClick={() => void actions.command({ type: "reject", ids: [item.id] })}>
                                Rejeitar
                            </Button>
                        </>
                    )}
                    {item.status === "rejected" && editable && (
                        <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.command({ type: "reopen", id: item.id })}>
                            <RotateCcw aria-hidden /> Trazer de volta
                        </Button>
                    )}
                    {item.status === "approved" && (
                        <Button size="sm" variant="outline" onClick={goTo}>
                            {item.entryId ? "Abrir no Mundo" : "Ver na linha do tempo"} <ArrowRight aria-hidden />
                        </Button>
                    )}
                    {running && run.redoing === item.id && <p className="text-xs text-white/60">A IA está refazendo este item.</p>}
                </footer>
            )}
            {redoing && <RedoDialog item={item} onClose={() => setRedoing(false)} />}
        </section>
    )
}

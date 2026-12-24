"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowRight, Check, Clock, PencilLine, RotateCcw, Save, TriangleAlert, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import { HISTORY_ALERT_LABELS, HISTORY_KIND_LABELS, isOpen, type HistoryChoice } from "../../../history/constants"
import type { HistoryItemDto } from "../../../history/dto"
import { itemTarget, targetItem } from "../../../history/identity"
import { historyEditSchema } from "../../../history/schema"
import { effective, type HistoryContent } from "../../../history/types"
import { conflictsOf, entryOf, isUndecided, lostTo, needsSession } from "../../../history/view"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import type { StructureRecordDto } from "../../../structure/dto"
import { TargetChoice } from "../structure/ProposalPanel"
import { Section } from "../timeline/timeline-ui"
import { usePreparationNavigation } from "../preparation-navigation"
import { formEdit, HistoryFields } from "./history-fields"
import { CertaintyBadge, notice, Prose, sessionDate, SourceList, SourcesBadge, StatusBadge } from "./history-ui"
import { useHistory } from "./history-context"

const CHANGED = "Este item mudou enquanto você escrevia. Seu texto continua aqui: confira e salve de novo."
const seen = ({ id, revision }: HistoryItemDto) => ({ id, revision })

/** A quem o item se refere: um registro da campanha, outro nome da proposta ou um registro novo. */
export function HistoryTarget({ item }: { item: HistoryItemDto }) {
    const { dto, items, editable, actions } = useHistory()
    const event = item.kind === "event"
    const kind = event ? "event" : (effective(item).entity ?? "npc")
    const options = [...new Set([...item.options, ...(item.target && item.target !== "new" ? [item.target] : [])])]
    const pointed = options.flatMap((option): StructureRecordDto[] => {
        const other = items.get(targetItem(option) ?? "")
        return other ? [{ id: option, entryId: null, kind: effective(other).entity ?? "npc", title: effective(other).title, excerpt: `Outro nome das suas fontes. ${effective(other).text}` }] : []
    })
    const choose = (target: string) => void actions.command({ type: "target", item: seen(item), target })
    const others = event ? [] : dto.items.filter((row) => row.kind === "entity" && row.id !== item.id && row.status !== "rejected" && !targetItem(row.target) && !options.includes(itemTarget(row.id)))
    return (
        <div className="space-y-2">
            <TargetChoice
                item={{ kind, target: item.target, options }}
                kindLabel={JOURNAL_ENTRY_KIND_LABELS[kind]}
                records={[...pointed, ...dto.records.map(({ entry, ...record }) => ({ ...record, entryId: entry?.id ?? null }))]}
                editable={editable}
                busy={actions.busy}
                onChoose={choose}
                title={event ? "Qual acontecimento é este" : "Quem ou o que é"}
                question={event ? "O diário já tem um acontecimento parecido. Escolha para não contar duas vezes." : "Este nome pode ser de alguém que já apareceu. A sua escolha vale para todos os trechos que o citam."}
                hint={event ? "O texto novo é acrescentado ao acontecimento. O que já estava escrito continua." : "O texto novo é acrescentado ao registro. Um nome diferente entra como apelido, só para você."}
            />
            {editable && others.length > 0 && (
                <Select value="" onValueChange={(id) => id && choose(itemTarget(id))} disabled={actions.busy}>
                    <SelectTrigger aria-label="É outro nome de">
                        <SelectValue placeholder="É outro nome de…" />
                    </SelectTrigger>
                    <SelectContent>
                        {others.map((row) => (
                            <SelectItem key={row.id} value={row.id}>
                                {effective(row).title}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
        </div>
    )
}

/** Os dois lados, com as fontes de cada um, e a resposta do mestre. */
export function Contradiction({ item }: { item: HistoryItemDto }) {
    const { editable, actions, open, items } = useHistory()
    const { sides, reason } = item.machine
    if (!sides) return null
    const choose = (choice: HistoryChoice) => void actions.command({ type: "choose", item: seen(item), choice })
    const answer = (choice: HistoryChoice, label: string) => (
        <Button key={choice} size="sm" variant={item.choice === choice ? "default" : "outline"} aria-pressed={item.choice === choice} disabled={!editable || actions.busy} onClick={() => item.choice !== choice && choose(choice)}>
            {item.choice === choice && <Check aria-hidden />} {label}
        </Button>
    )
    return (
        <div className="space-y-3">
            {reason && <Prose className="text-xs text-white/65">{reason}</Prose>}
            <div className="grid gap-2 sm:grid-cols-2">
                {sides.map((side, i) => (
                    <section key={i} aria-label={`Lado ${i + 1}`} className={cn("space-y-2 rounded-xl border p-3", item.choice === (i ? "b" : "a") ? "border-primary/60 bg-primary/10" : "border-white/10")}>
                        <Prose>{side.text}</Prose>
                        <SourceList sources={side.sources} label={`Fontes do lado ${i + 1}`} />
                        {side.item && items.has(side.item) && (
                            <Button size="sm" variant="ghost" onClick={() => open(side.item)}>
                                Ver {HISTORY_KIND_LABELS[items.get(side.item)!.kind].toLowerCase()} <ArrowRight aria-hidden />
                            </Button>
                        )}
                    </section>
                ))}
            </div>
            <div role="group" aria-label="O que vale" className="flex flex-wrap gap-2">
                {answer("a", "Vale o primeiro")}
                {answer("b", "Vale o segundo")}
                {answer("both", "Os dois aconteceram")}
                {answer("unsure", "Não sei")}
                {item.choice && editable && (
                    <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "reset", item: seen(item) })}>
                        <Undo2 aria-hidden /> Decidir de novo
                    </Button>
                )}
            </div>
            {item.choice === "unsure" && <p className="text-xs text-white/60">Os dois lados entram como não confirmados.</p>}
        </div>
    )
}

/** O que está aprovado ao lado do que as fontes dizem agora. */
function UpdateReview({ item }: { item: HistoryItemDto }) {
    const { dto, editable, actions, approve } = useHistory()
    const { update } = item
    if (!update) return null
    const before = effective(item)
    // O servidor troca o texto e mantém o resto do que o mestre escreveu.
    const after: HistoryContent = effective({ machine: update.machine, edit: item.edit && { ...item.edit, text: update.machine.text } })
    const contradiction = item.kind === "contradiction"
    const lines = (content: HistoryContent) => (contradiction ? (content.sides ?? []).map((side) => side.text).join("\n\n") : content.text) || "Sem texto."
    const apply = () => (contradiction ? void actions.approve({ items: [seen(item)], uncertain: false, share: [], seen: { entries: {}, plan: dto.plan.revision, state: dto.state.revision }, batch: false }, crypto.randomUUID()) : approve([item.id], false))
    return (
        <section aria-label="Atualização sugerida" className="space-y-3 rounded-xl border border-amber-400/25 p-3">
            <p className="text-xs text-white/70">As fontes mudaram depois da aprovação. Nada muda na campanha até você aplicar.</p>
            {([["Aprovado", before, item.sources], ["Nas fontes agora", after, update.sources]] as const).map(([label, content, sources]) => (
                <section key={label} aria-label={label} className="space-y-1.5 rounded-lg border border-white/10 p-2">
                    <h4 className="text-xs font-semibold text-white/80">{label}</h4>
                    {before.title !== after.title && <p className="text-sm font-medium text-white">{content.title}</p>}
                    <Prose>{lines(content)}</Prose>
                    <SourcesBadge sources={sources} />
                </section>
            ))}
            {editable && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={actions.busy} onClick={apply}>
                        {contradiction ? "Decidir de novo" : "Aplicar"}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "dismiss", item: seen(item) })}>
                        Manter o aprovado
                    </Button>
                </div>
            )}
        </section>
    )
}

function Links({ item }: { item: HistoryItemDto }) {
    const { dto, items, open } = useHistory()
    const now = effective(item)
    const night = now.session ? items.get(now.session) : undefined
    const node = dto.plan.nodes.find((row) => row.id === now.node)
    const names = now.involved.flatMap((id) => items.get(id) ?? [])
    const cited = item.kind === "entity" ? dto.items.filter((row) => row.kind === "event" && row.status !== "rejected" && effective(row).involved.includes(item.id)) : item.kind === "session" ? dto.items.filter((row) => row.kind === "event" && row.status !== "rejected" && effective(row).session === item.id) : []
    const link = (row: HistoryItemDto) => (
        <button key={row.id} type="button" className="mr-2 rounded text-left text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => open(row.id)}>
            {effective(row).title}
        </button>
    )
    const line = (label: string, content: ReactNode) => (
        <div className="space-y-0.5">
            <dt className="text-xs text-white/50">{label}</dt>
            <dd className="break-words text-white/85">{content}</dd>
        </div>
    )
    return (
        <dl className="space-y-3">
            {item.kind === "session" && line("Data", sessionDate(item, dto.sessions))}
            {item.kind === "event" && line("Sessão", needsSession(item) ? <>Falta escolher{night && <>. Sugestão: {link(night)}</>}</> : night ? link(night) : "Sem sessão definida")}
            {item.kind === "entity" && line("Tipo", JOURNAL_ENTRY_KIND_LABELS[now.entity ?? "npc"])}
            {names.length > 0 && line("Quem participa", names.map(link))}
            {node && line("No plano", node.title)}
            {cited.length > 0 && line(item.kind === "session" ? "Acontecimentos" : "Aparece em", cited.map(link))}
        </dl>
    )
}

/** Como a entrada do diário está hoje: o texto novo entra depois dele. */
function InJournal({ item }: { item: HistoryItemDto }) {
    const { dto, openRecord } = useHistory()
    const record = entryOf(item, dto)
    if (!record?.entry) return null
    const { id, body, visibility } = record.entry
    return (
        <Section title="Como está no diário" hint={visibility === "master" ? "Só você lê." : "Jogadores leem esta entrada. O texto novo entra como segredo, a menos que você libere."}>
            <p className="text-sm font-medium text-white">{record.title}</p>
            {body ? <Prose className="max-h-48 overflow-y-auto">{body}</Prose> : <p className="text-xs text-white/50">Sem texto.</p>}
            <Button size="sm" variant="outline" onClick={() => openRecord(id)}>
                Abrir no Mundo <ArrowRight aria-hidden />
            </Button>
        </Section>
    )
}

export function PointContent({ item }: { item: HistoryItemDto }) {
    const { dto } = useHistory()
    const { text, loose, node } = effective(item)
    const at = dto.plan.nodes.find((row) => row.id === node)
    return (
        <div className="space-y-3">
            {text ? <Prose>{text}</Prose> : <p className="text-sm text-white/55">Nada escrito ainda.</p>}
            {at && <p className="text-sm text-white/80">No plano: <strong className="font-medium text-white">{at.title}</strong></p>}
            {loose.length > 0 && (
                <Section title="Pontas soltas">
                    <ul className="list-disc space-y-1 pl-5 text-sm text-white/80">
                        {loose.map((row, i) => (
                            <li key={i}>{row}</li>
                        ))}
                    </ul>
                </Section>
            )}
        </div>
    )
}

export function NextContent({ item }: { item: HistoryItemDto }) {
    const { text, chapters, next } = effective(item)
    return (
        <div className="space-y-3">
            {text && <Prose>{text}</Prose>}
            {chapters.length > 0 && (
                <Section title="Capítulos em linhas gerais">
                    <ol className="space-y-2">
                        {chapters.map((chapter, i) => (
                            <li key={i}>
                                <p className="text-sm font-medium text-white">{chapter.title}</p>
                                <Prose>{chapter.text}</Prose>
                            </li>
                        ))}
                    </ol>
                </Section>
            )}
            {next && (
                <Section title="Próxima sessão">
                    <p className="text-sm font-medium text-white">{next.title}</p>
                    <Prose>{next.text}</Prose>
                </Section>
            )}
        </div>
    )
}

export function HistoryPanel({ item, focus, onClose, className }: { item: HistoryItemDto; focus: boolean; onClose: () => void; className?: string }) {
    const { dto, editable, actions, approve, withdraw, drafts, setDraft, open, openRecord } = useHistory()
    const navigation = usePreparationNavigation()
    const heading = useRef<HTMLHeadingElement>(null)
    const [error, setError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        if (!focus) return
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "nearest" })
        // Só ao abrir o item.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const pending = isOpen(item.status)
    const draft = pending && editable ? drafts.get(item.id) : undefined
    const now = effective(item)
    const id = `history-heading-${item.id}`
    const conflicts = conflictsOf(item, dto.items).filter((row) => row.choice === null)
    const blank = item.kind === "point" && !now.text && !now.node && !now.loose.length
    const undecided = isUndecided(item)
    const homeless = needsSession(item)
    const lost = lostTo(item, dto.items)
    // Veio de uma nota que não pode mais ser lida: só dá para rejeitar, ou ler as fontes de novo.
    const hidden = item.alerts.includes("hidden")
    const leave = () => {
        setDraft(item.id, null)
        setError(null)
    }
    const save = async () => {
        if (!draft || saving) return
        // Outra janela mudou este item: a primeira vez só avisa, e salvar de novo é escolha dele.
        if (draft.base !== item.revision) {
            setDraft(item.id, { ...draft, base: item.revision })
            return setError(CHANGED)
        }
        const parsed = historyEditSchema.safeParse(formEdit(draft.form))
        if (!parsed.success) return setError(parsed.error.issues[0]?.path[0] === "loose" ? "Há pontas soltas demais ou longas demais." : (parsed.error.issues[0]?.message ?? "Confira os campos."))
        setError(null)
        if (!Object.keys(parsed.data).length) return leave()
        setSaving(true)
        const saved = await actions.command({ type: "edit", item: seen(item), changes: parsed.data })
        setSaving(false)
        if (saved) leave()
        else setError("Não foi salvo. Seu texto continua aqui.")
    }
    const status = (next: "pending" | "later" | "rejected") => void actions.command({ type: "status", items: [seen(item)], status: next })
    return (
        <section
            aria-labelledby={id}
            data-testid="history-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                onClose()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs text-white/50">{HISTORY_KIND_LABELS[item.kind]}</p>
                    <h3 ref={heading} id={id} tabIndex={-1} className="scroll-mt-28 break-words text-base font-semibold outline-none">
                        {now.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {item.kind !== "contradiction" && <CertaintyBadge item={item} />}
                        <StatusBadge item={item} />
                    </div>
                </div>
                <Button size="icon" variant="ghost" aria-label="Fechar detalhes" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3" inert={saving}>
                {draft && draft.base !== item.revision && (
                    <p role="alert" className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Este item mudou depois que você começou a escrever. Seu texto continua aqui.
                    </p>
                )}
                {item.alerts.map((alert) => (
                    <p key={alert} className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {HISTORY_ALERT_LABELS[alert]}
                    </p>
                ))}
                {lost && (
                    <div className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                        <p className="min-w-0">
                            Você respondeu que o outro lado é que vale. Para usar este, mude a resposta.{" "}
                            <button type="button" className="rounded font-medium underline outline-none focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => open(lost.id)}>
                                Ver “{lost.machine.title}”
                            </button>
                        </p>
                    </div>
                )}
                {pending &&
                    conflicts.map((row) => (
                        <div key={row.id} className={notice}>
                            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                            <p className="min-w-0">
                                As fontes se contradizem sobre isto. Resolva antes, ou aprove como incerto.{" "}
                                <button type="button" className="rounded font-medium underline outline-none focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => open(row.id)}>
                                    Ver “{row.machine.title}”
                                </button>
                            </p>
                        </div>
                    ))}
                {draft ? (
                    <HistoryFields
                        item={item}
                        form={draft.form}
                        onChange={(change) => {
                            setError(null)
                            setDraft(item.id, { ...draft, form: { ...draft.form, ...change } })
                        }}
                    />
                ) : (
                    <>
                        <UpdateReview item={item} />
                        {item.kind === "contradiction" ? (
                            !item.update && !hidden && <Contradiction item={item} />
                        ) : (
                            <>
                                {now.reason && <p className="text-xs text-white/60">{now.reason}</p>}
                                {item.kind === "point" ? <PointContent item={item} /> : item.kind === "next" ? <NextContent item={item} /> : now.text ? <Prose>{now.text}</Prose> : hidden ? null : <p className="text-xs text-white/50">Sem texto.</p>}
                                <Links item={item} />
                                {now.book && (
                                    <Section title="Diferente do planejado ou do livro" hint={now.book.reason}>
                                        <SourceList sources={now.book.sources} label="Trechos do livro" />
                                    </Section>
                                )}
                                {(item.kind === "entity" || item.kind === "event") && (pending || item.status === "known") && !hidden && <HistoryTarget item={item} />}
                                <InJournal item={item} />
                                {(!hidden || item.sources.length > 0) && <Section title="De onde veio">{item.sources.length ? <SourceList sources={item.sources} /> : <p className="text-xs text-white/60">{item.status === "approved" ? "Nenhuma fonte disponível." : item.kind === "next" ? "É uma sugestão da IA, não um fato da campanha." : "Nenhuma das suas fontes diz isto. Só aprove se você souber que aconteceu."}</p>}</Section>}
                                {pending && item.edit && editable && (
                                    <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.command({ type: "reset", item: seen(item) })}>
                                        <Undo2 aria-hidden /> Voltar ao que foi proposto
                                    </Button>
                                )}
                            </>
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
                <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3 empty:hidden">
                    {pending && editable && (
                        <>
                            {item.kind !== "contradiction" && !hidden && (
                                <>
                                    <Button size="sm" disabled={actions.busy || undecided || homeless || blank || lost !== undefined} onClick={() => approve([item.id], false)}>
                                        <Check aria-hidden /> {item.kind === "point" ? "Confirmar" : "Aprovar"}
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => setDraft(item.id, { form: {}, base: item.revision })}>
                                        <PencilLine aria-hidden /> Editar
                                    </Button>
                                </>
                            )}
                            {item.status === "pending" && (
                                <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => status("later")}>
                                    <Clock aria-hidden /> Depois
                                </Button>
                            )}
                            <Button size="sm" variant="ghost" className="ml-auto text-red-300 hover:text-red-200" disabled={actions.busy} onClick={() => status("rejected")}>
                                Rejeitar
                            </Button>
                            {!hidden && (undecided || homeless || blank) && <p className="basis-full text-xs text-amber-200">{undecided ? "Escolha acima antes de aprovar." : homeless ? "Edite e diga em qual sessão isto aconteceu, ou deixe sem sessão, antes de aprovar." : "Escreva onde o grupo está antes de confirmar."}</p>}
                        </>
                    )}
                    {item.status === "rejected" && editable && !lost && (
                        <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => status("pending")}>
                            <RotateCcw aria-hidden /> Trazer de volta
                        </Button>
                    )}
                    {item.applied && (
                        <>
                            {item.applied.entry && (
                                <Button size="sm" variant="outline" onClick={() => openRecord(item.applied!.entry!.id)}>
                                    Abrir no Mundo <ArrowRight aria-hidden />
                                </Button>
                            )}
                            {(item.kind === "point" || item.kind === "next") && (
                                <Button size="sm" variant="outline" onClick={() => navigation?.go({ area: "linha-do-tempo", item: now.node })}>
                                    Ver na linha do tempo <ArrowRight aria-hidden />
                                </Button>
                            )}
                            {editable && (
                                <Button size="sm" variant="ghost" className="ml-auto" disabled={actions.busy} onClick={() => withdraw({ item })}>
                                    <Undo2 aria-hidden /> Retirar
                                </Button>
                            )}
                        </>
                    )}
                </footer>
            )}
        </section>
    )
}

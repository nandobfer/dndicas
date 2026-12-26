"use client"

import { useId, useState, type ReactNode } from "react"
import { Eye, Loader2, X } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { useCampaignJournalSummary } from "../../../hooks/useCampaignJournal"
import { useEntryKnowledge, useKnowledgeActions, useKnowledgePreview, type KnowledgePreview } from "../../../hooks/useCampaignKnowledge"
import { useCampaignJournalEntry } from "../../../hooks/useJournalMentions"
import { JOURNAL_BEING_KINDS } from "../../../journal/constants"
import {
    KNOWLEDGE_KIND_LABELS,
    KNOWLEDGE_KINDS,
    KNOWLEDGE_LIMITS,
    KNOWLEDGE_SHOWN,
    KNOWLEDGE_SHOWN_LABELS,
    KNOWLEDGE_STANCE_LABELS,
    KNOWLEDGE_STANCES,
    KNOWLEDGE_TRUTH_LABELS,
    KNOWLEDGE_TRUTHS,
    PARTY,
    waitingFor,
    type EntryKnowledgeDto,
    type MasterKnowledgeDto,
} from "../../../journal/knowledge"
import { emptyKnowledge, knowledgeForm, knowledgeInput, recipientName, type Discovery, type KnowledgeForm } from "../../../journal/knowledge-form"
import type { JournalEntryDto, JournalMemberOption } from "../../../journal/types"
import { SwitchRow, WindowSkeleton } from "../../window"
import { JournalMarkdownEditor } from "../editor/JournalMarkdownEditor"
import { StackedDetails } from "../entity/entity-context"
import { MentionField } from "../MentionField"
import { KnowledgeItem, sessionDay } from "./KnowledgeList"

const NONE = "none"
const options = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }))

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
    return (
        <div role="group" aria-label={label} className="space-y-1.5">
            <p className="text-sm font-medium">{label}</p>
            {children}
            {hint && <p className="text-xs text-white/60">{hint}</p>}
        </div>
    )
}

function Picked({ title, onRemove }: { title: string; onRemove: () => void }) {
    return (
        <span className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/80">
            {title}
            <button type="button" className="rounded-full p-0.5 hover:bg-white/10" onClick={onRemove} aria-label={`Remover ${title}`}>
                <X className="size-3" aria-hidden />
            </button>
        </span>
    )
}

function People({ label, members, value, party = false, onChange }: { label: string; members: readonly JournalMemberOption[]; value: readonly string[]; party?: boolean; onChange: (ids: string[]) => void }) {
    const id = useId()
    const rows = [...(party ? [{ memberId: PARTY, name: "Grupo todo" }] : []), ...members]
    return (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
            {rows.map(({ memberId, name }) => (
                <li key={memberId} className="flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 text-sm pointer-coarse:min-h-11">
                    <Checkbox id={`${id}-${memberId}`} checked={value.includes(memberId)} onCheckedChange={(on) => onChange(on ? [...new Set([...value, memberId])] : value.filter((other) => other !== memberId))} />
                    <label htmlFor={`${id}-${memberId}`} className="cursor-pointer">
                        {name}
                    </label>
                </li>
            ))}
        </ul>
    )
}

function DiscoveryFields({ value, members, sessions, onChange }: { value: Discovery; members: readonly JournalMemberOption[]; sessions: EntryKnowledgeDto["sessions"]; onChange: (value: Discovery) => void }) {
    return (
        <div className="space-y-3">
            <Input aria-label="Como descobriram" placeholder="Como descobriram? Ex.: leram a carta do duque" maxLength={KNOWLEDGE_LIMITS.how} value={value.how} onChange={(event) => onChange({ ...value, how: event.target.value })} />
            <Select value={value.session ?? NONE} onValueChange={(next) => onChange({ ...value, session: next === NONE ? null : next })}>
                <SelectTrigger aria-label="Sessão da descoberta">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={NONE}>Sem sessão</SelectItem>
                    {sessions.map((session) => (
                        <SelectItem key={session.id} value={session.id}>{`${sessionDay(session)}${session.title ? ` · ${session.title}` : ""}`}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {members.length > 0 && (
                <div className="space-y-1.5">
                    <p className="text-xs text-white/60">Quem descobriu</p>
                    <People label="Quem descobriu" members={members} value={value.by} onChange={(by) => onChange({ ...value, by })} />
                </div>
            )}
        </div>
    )
}

export interface KnowledgeDialogProps {
    campaignId: string
    entryId: string
    /** Nulo: uma informação nova. */
    item?: MasterKnowledgeDto | null
    /** O que já vem preenchido numa nova. */
    start?: Partial<KnowledgeForm>
    /** A pista do roteiro que está sendo contada (DND-178). */
    clue?: string
    onClose: () => void
}

/** Escreve o que se sabe e escolhe quem recebe (DND-142). Nada chega a ninguém antes de confirmar. */
export function KnowledgeDialog(props: KnowledgeDialogProps) {
    const { campaignId, entryId, onClose } = props
    const summary = useCampaignJournalSummary(campaignId)
    const entry = useCampaignJournalEntry(campaignId, entryId)
    const knowledge = useEntryKnowledge(campaignId, entryId)
    const failed = [summary, entry, knowledge].find((query) => query.isError && !query.data)
    if (summary.data && entry.data && knowledge.data)
        return (
            <StackedDetails editing>
                <Form {...props} entry={entry.data} knowledge={knowledge.data} members={summary.data.members ?? []} reload={async () => (await Promise.all([knowledge.refetch(), entry.refetch()]))[0].data} />
            </StackedDetails>
        )
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg">
                <GlassModalTitle>O que se sabe</GlassModalTitle>
                <GlassModalDescription>Quem recebe e como descobriu.</GlassModalDescription>
                <div className="mt-4">
                    {failed ? (
                        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="mr-auto">{apiErrorMessage(failed.error, "Não foi possível carregar o que se sabe.")}</span>
                            <Button size="sm" variant="outline" onClick={() => void failed.refetch()}>
                                Tentar de novo
                            </Button>
                        </div>
                    ) : (
                        <WindowSkeleton rows={4} />
                    )}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

function Form({ campaignId, entryId, item = null, start, clue, entry, knowledge, members, reload, onClose }: KnowledgeDialogProps & { entry: JournalEntryDto; knowledge: EntryKnowledgeDto; members: readonly JournalMemberOption[]; reload: () => Promise<EntryKnowledgeDto | undefined> }) {
    const [initial] = useState(() => {
        if (item) return knowledgeForm(item)
        const form = emptyKnowledge(start)
        // O Escudo conhece a partida; a lista usa o id da análise, que muda quando há gravação.
        const at = form.discovery.session
        return { ...form, discovery: { ...form.discovery, session: knowledge.sessions.find(({ id, play }) => at && (id === at || play === at))?.id ?? null } }
    })
    const [form, setForm] = useState(initial)
    // As revisões que o mestre tinha à vista ao abrir: uma mudança feita em outro lugar vira conflito, nunca é passada por cima.
    const [target, setTarget] = useState(item && { id: item.id, revision: item.revision })
    const [entryRevision, setEntryRevision] = useState(knowledge.revision)
    const [release, setRelease] = useState(false)
    const [conflict, setConflict] = useState(false)
    const [gone, setGone] = useState(false)
    const [discard, setDiscard] = useState(false)
    const actions = useKnowledgeActions(campaignId, entryId)
    const set = (over: Partial<KnowledgeForm>) => setForm((current) => ({ ...current, ...over }))
    const { input, error } = knowledgeInput(form)
    const visibility = entry.master?.visibility ?? { mode: "master" as const, memberIds: [] }
    const waiting = waitingFor(form.to.map((to) => ({ to })), visibility)
    const aliases = [...new Set([...(entry.master?.secretAliases ?? []), ...entry.aliases])]
    const renamed = item?.identityNow && item.identityName && item.identity && "entryId" in item.identity && form.other?.id === item.identity.entryId && form.other.title !== item.identityNow ? item.identityNow : null
    const editing = JSON.stringify(form) !== JSON.stringify(initial)
    const close = () => (actions.busy ? undefined : editing ? setDiscard(true) : onClose())

    const save = async () => {
        if (!input) return
        const releasing = release && waiting.length ? entryRevision : null
        const result = await (target ? actions.update(target, input, releasing) : actions.create(input, releasing, clue))
        if (result === "ok") onClose()
        else setConflict(result === "conflict")
    }
    const adoptCurrent = async () => {
        const fresh = await reload()
        if (!fresh) return
        const current = target && fresh.items.find(({ id }) => id === target.id)
        setGone(Boolean(target && !current))
        setTarget(current ? { id: current.id, revision: current.revision } : null)
        setEntryRevision(fresh.revision)
        setConflict(false)
    }

    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="xl" className="max-h-[90dvh] overflow-auto" data-testid="knowledge-dialog">
                <GlassModalTitle>{item ? "Corrigir o que se sabe" : "Revelar uma informação"}</GlassModalTitle>
                <GlassModalDescription>Sobre “{entry.title}”. Só quem você escolher recebe, e só depois de confirmar.</GlassModalDescription>
                <div className="mt-4 space-y-5">
                    <GlassSelector options={options(KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LABELS)} value={form.kind} onChange={(kind) => set({ kind: kind as KnowledgeForm["kind"] })} size="sm" layoutId="knowledge-kind" />
                    {form.kind === "identity" && (
                        <Field label="Identidade revelada" hint="Só quem recebe passa a ver este nome, inclusive na busca e nas menções.">
                            {form.alias || form.other ? (
                                <div className="space-y-2">
                                    <Picked title={form.alias ?? form.other!.title} onRemove={() => set({ alias: null, other: null })} />
                                    {renamed && (
                                        <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
                                            A entrada agora se chama “{renamed}”. Quem recebeu continua lendo “{form.other!.title}”.
                                            <Button size="sm" variant="outline" onClick={() => set({ other: { ...form.other!, title: renamed } })}>
                                                Revelar o nome novo
                                            </Button>
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {aliases.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5">
                                            {aliases.map((alias) => (
                                                <Button key={alias} size="sm" variant="outline" onClick={() => set({ alias, other: null })}>
                                                    {alias}
                                                </Button>
                                            ))}
                                        </div>
                                    )}
                                    <MentionField campaignId={campaignId} exclude={[entryId]} label="Ou é outra entrada" placeholder="Ou é outra entrada do diário…" onPick={({ id, kind, title }) => set({ alias: null, other: { id, kind, title } })} />
                                </div>
                            )}
                        </Field>
                    )}
                    <JournalMarkdownEditor campaignId={campaignId} id="knowledge-text" label={form.kind === "fact" ? "Informação" : "Texto (opcional)"} compact maxLength={KNOWLEDGE_LIMITS.text} mentions={item?.mentions} value={form.text} onChange={(text) => set({ text })} />
                    <Field label="Como quem recebe vê" hint="Quem recebe lê o que você escreveu. Nada avisa que a informação é falsa.">
                        <GlassSelector options={options(KNOWLEDGE_SHOWN, KNOWLEDGE_SHOWN_LABELS)} value={form.shown} onChange={(shown) => set({ shown: shown as KnowledgeForm["shown"] })} size="sm" layoutId="knowledge-shown" />
                        {form.shown === "belief" && (form.believer ? <Picked title={form.believer.title} onRemove={() => set({ believer: null })} /> : <MentionField campaignId={campaignId} kinds={JOURNAL_BEING_KINDS} exclude={[]} label="De quem é a crença" placeholder="De quem é a crença…" onPick={({ id, kind, title }) => set({ believer: { id, kind, title } })} />)}
                    </Field>
                    <section aria-label="Só para você" className="space-y-4 rounded-xl border border-amber-400/25 bg-amber-500/5 p-3">
                        <p className="text-xs font-semibold text-amber-200">Só para você</p>
                        <Field label="A verdade">
                            <GlassSelector options={options(KNOWLEDGE_TRUTHS, KNOWLEDGE_TRUTH_LABELS)} value={form.truth} onChange={(truth) => set({ truth: truth as KnowledgeForm["truth"] })} size="sm" layoutId="knowledge-truth" />
                        </Field>
                        <Field label="Quem mais sabe na história">
                            <ul className="space-y-2">
                                {form.npcs.map((npc, index) => {
                                    const change = (over: Partial<typeof npc>) => set({ npcs: form.npcs.map((row, at) => (at === index ? { ...row, ...over } : row)) })
                                    return (
                                        <li key={npc.entry.id} className="space-y-2 rounded-lg border border-white/10 p-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Picked title={npc.entry.title} onRemove={() => set({ npcs: form.npcs.filter((_, at) => at !== index) })} />
                                                <GlassSelector options={options(KNOWLEDGE_STANCES, KNOWLEDGE_STANCE_LABELS)} value={npc.stance} onChange={(stance) => change({ stance: stance as typeof npc.stance })} size="sm" layoutId={`knowledge-npc-${npc.entry.id}`} />
                                            </div>
                                            <Input aria-label={`Anotação sobre ${npc.entry.title}`} placeholder="Anotação (opcional)" maxLength={KNOWLEDGE_LIMITS.npcNote} value={npc.note} onChange={(event) => change({ note: event.target.value })} />
                                        </li>
                                    )
                                })}
                            </ul>
                            {form.npcs.length < KNOWLEDGE_LIMITS.npcs && <MentionField campaignId={campaignId} kinds={JOURNAL_BEING_KINDS} exclude={form.npcs.map(({ entry: { id } }) => id)} label="NPC que sabe" placeholder="Adicionar NPC ou personagem…" onPick={({ id, kind, title }) => set({ npcs: [...form.npcs, { entry: { id, kind, title }, stance: "knows", note: "" }] })} />}
                        </Field>
                    </section>
                    <Field label="Quem recebe" hint="Sem ninguém marcado, a informação fica só com você. “Grupo todo” inclui quem entrar depois.">
                        <People label="Destinatários" members={members} value={form.to} party onChange={(to) => set({ to })} />
                    </Field>
                    {waiting.length > 0 && (
                        <div role="status" className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
                            <p>
                                {waiting.map((to) => recipientName(to, members)).join(", ")} ainda não {waiting.length === 1 ? "vê" : "veem"} “{entry.title}” e não {waiting.length === 1 ? "recebe" : "recebem"} nada até a entrada ser liberada.
                            </p>
                            <SwitchRow label="Liberar a entrada junto" hint="O texto salvo da entrada passa a ser lido por eles. Os trechos “Só para o mestre” ficam com você." value={release} set={setRelease} />
                        </div>
                    )}
                    {form.to.length > 0 && (
                        <Field label="A descoberta">
                            {form.to.length > 1 && <SwitchRow label="Cada um descobriu de um jeito" value={form.separate} set={(separate) => set({ separate, each: separate ? Object.fromEntries(form.to.map((to) => [to, form.each[to] ?? form.discovery])) : form.each })} />}
                            {form.separate && form.to.length > 1 ? (
                                form.to.map((to) => (
                                    <section key={to} aria-label={recipientName(to, members)} className="space-y-2 rounded-lg border border-white/10 p-2">
                                        <p className="text-xs font-semibold text-white/70">{recipientName(to, members)}</p>
                                        <DiscoveryFields value={form.each[to] ?? form.discovery} members={members} sessions={knowledge.sessions} onChange={(value) => set({ each: { ...form.each, [to]: value } })} />
                                    </section>
                                ))
                            ) : (
                                <DiscoveryFields value={form.discovery} members={members} sessions={knowledge.sessions} onChange={(discovery) => set({ discovery, separate: false })} />
                            )}
                        </Field>
                    )}
                    {form.to.length > 0 && <Check key={JSON.stringify(form)} campaignId={campaignId} entryId={entryId} form={form} members={members} releasing={release} />}
                    {gone && (
                        <p role="status" className="text-xs text-amber-200">
                            Esta informação foi excluída em outra aba. Seu texto continua aqui: ao salvar, ela é registrada de novo.
                        </p>
                    )}
                    {conflict && (
                        <p className="text-xs text-amber-300" role="alert">
                            Isto mudou em outra aba. Seu texto continua aqui.{" "}
                            <button type="button" className="underline" onClick={() => void adoptCurrent()}>
                                Salvar por cima da versão atual
                            </button>
                        </p>
                    )}
                    {error && editing && <p className="text-xs text-amber-200">{error}</p>}
                </div>
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={close} disabled={actions.busy}>
                        Cancelar
                    </Button>
                    <Button onClick={() => void save()} disabled={actions.busy || conflict || !input}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : form.to.length ? <Eye aria-hidden /> : null}
                        {item ? "Salvar" : form.to.length ? "Revelar" : "Guardar só para mim"}
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog open={discard} onOpenChange={setDiscard} title="Descartar o que escreveu?" description="A informação volta a ser o que estava salvo." confirmLabel="Descartar" variant="destructive" onConfirm={onClose} />
        </GlassModal>
    )
}

/** O que uma das pessoas vai ler, calculado pelo servidor. Some quando o texto muda: nunca mostra uma conferência velha. */
function Check({ campaignId, entryId, form, members, releasing }: { campaignId: string; entryId: string; form: KnowledgeForm; members: readonly JournalMemberOption[]; releasing: boolean }) {
    const readers = members.filter(({ memberId, blocked }) => !blocked && (form.to.includes(PARTY) || form.to.includes(memberId)))
    const preview = useKnowledgePreview(campaignId, entryId)
    const [shown, setShown] = useState<{ name: string; result: KnowledgePreview } | null>(null)
    const { input } = knowledgeInput(form)
    if (!readers.length) return null
    return (
        <Field label="Conferir antes de enviar">
            <div className="flex flex-wrap gap-1.5">
                {readers.map(({ memberId, name }) => (
                    <Button key={memberId} size="sm" variant="outline" disabled={!input || preview.isPending} onClick={() => input && preview.mutate({ knowledge: input, memberId }, { onSuccess: (result) => setShown({ name, result }) })}>
                        <Eye aria-hidden /> O que {name} lê
                    </Button>
                ))}
            </div>
            {preview.isError && (
                <p role="alert" className="text-xs text-destructive">
                    {apiErrorMessage(preview.error, "Não foi possível conferir agora.")}
                </p>
            )}
            {shown && !preview.isError && (
                <div role="status" className="space-y-2 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3" data-testid="knowledge-preview">
                    <p className="text-xs text-sky-100">
                        {shown.result.visible || releasing ? `${shown.name} vai ler:` : `${shown.name} só lê isto depois que a entrada for liberada:`}
                    </p>
                    {shown.result.item ? <KnowledgeItem campaignId={campaignId} item={shown.result.item} /> : <p className="text-sm text-white/70">Nada chega a {shown.name}.</p>}
                    {shown.result.warnings.map((warning) => (
                        <p key={warning} className="text-xs text-amber-200">
                            {warning}
                        </p>
                    ))}
                </div>
            )}
        </Field>
    )
}

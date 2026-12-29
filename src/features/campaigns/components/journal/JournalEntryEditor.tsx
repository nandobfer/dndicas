"use client"

import { useCallback, useMemo, useState } from "react"
import { Loader2, Mic, NotebookPen, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_ENTRY_KINDS, JOURNAL_LIMITS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS, JOURNAL_VISIBILITY_MODES, catalogKindOf, isStoryFact, statusesOf, type JournalEntryKind, type JournalEntryStatus, type JournalVisibilityMode } from "../../journal/constants"
import { HIDDEN_ALIAS, type JournalAlias } from "../../journal/aliases"
import { detailsOf, emptyDetails, type JournalDetails } from "../../journal/details"
import type { JournalEntryInput } from "../../journal/schema"
import { isRelationType, relationKey, RELATION_TYPE_LABELS, RELATION_TYPES, UNTYPED_RELATION } from "../../journal/relations"
import { sourceKey } from "../../journal/sources"
import type { JournalEntryDraftDto, JournalEntryDto, JournalMemberOption, JournalMentionDto } from "../../journal/types"
import { isJournalConflict, useCampaignJournalActions, useCampaignJournalDraft, useCampaignJournalSubjects } from "../../hooks/useCampaignJournal"
import { useWorldMatches } from "../../hooks/useCampaignWorld"
import { nameKey } from "../../journal/aliases"
import { isWorldKind } from "../../world/constants"
import { CheckboxField } from "../CheckboxField"
import { AttachmentPicker } from "./AttachmentPicker"
import { JournalMarkdownEditor } from "./editor/JournalMarkdownEditor"
import { JournalMentionsProvider, MentionTargetsContext } from "./entity/entity-context"
import { JournalMentionBadge } from "./entity/JournalMentionBadge"
import { EntryDetailsFields } from "./EntryDetailsFields"
import { MentionDrop, MentionField } from "./MentionField"
import { CatalogPicker, type CatalogChoice } from "./CatalogPicker"
import { formatSourceAt } from "./JournalEntryCard"
import { SourcePicker } from "./SourcePicker"
import { useCloseGuard } from "@/features/desktop/windows/close-guard"
import { useUpdateHold } from "@/features/desktop/update-activity"

type Relation = JournalEntryInput["relations"][number]
type Source = JournalEntryInput["sources"][number]

interface Form {
    kind: JournalEntryKind
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string
    aliases: JournalAlias[]
    relations: Relation[]
    attachments: string[]
    subject: string
    catalog: CatalogChoice | null
    sources: Source[]
    details: JournalDetails
    timeline: boolean
    timelineOrder: string
    timelineLabel: string
    mode: JournalVisibilityMode
    memberIds: string[]
    /** Nulo enquanto o mestre não mexe: a entrada nova segue o tipo escolhido. */
    happened: boolean | null
}

const AUDIENCE_HINTS: Record<JournalVisibilityMode, string> = {
    party: "O grupo lê assim que você salvar.",
    members: "Os jogadores escolhidos leem assim que você salvar.",
    master: "Só você vê esta entrada.",
}

const NO_SUBJECT = "nenhum"
const NO_NATURE = "nenhuma"
const NO_MENTIONS: readonly JournalMentionDto[] = []

export interface JournalEntryEditorStart {
    kind: JournalEntryKind
    /** Para "Documentar no diário" (sessão gravada, NPC): entrada já preenchida. */
    prefill?: Partial<Pick<JournalEntryInput, "title" | "body" | "sources" | "subject">>
}

function formOf(kind: JournalEntryKind, draft: JournalEntryDraftDto | null, prefill?: JournalEntryEditorStart["prefill"]): Form {
    return {
        kind: draft?.kind ?? kind,
        status: draft?.status ?? null,
        title: draft?.title ?? prefill?.title ?? "",
        body: draft?.body ?? prefill?.body ?? "",
        tags: draft?.tags.join(", ") ?? "",
        aliases: draft?.aliases ?? [],
        relations: draft?.relations ?? [],
        attachments: draft?.attachments ?? [],
        subject: draft?.subject ? `${draft.subject.kind}:${draft.subject.id}` : prefill?.subject ? `${prefill.subject.kind}:${prefill.subject.id}` : NO_SUBJECT,
        catalog: draft?.catalog ?? null,
        sources: draft?.sources ?? prefill?.sources ?? [],
        details: draft?.details ?? emptyDetails(),
        timeline: Boolean(draft?.timeline),
        timelineOrder: String(draft?.timeline?.order ?? 0),
        timelineLabel: draft?.timeline?.label ?? "",
        mode: draft?.visibility.mode ?? "master",
        memberIds: draft?.visibility.memberIds ?? [],
        happened: draft?.happened ?? null,
    }
}

function inputOf(form: Form): JournalEntryInput {
    const [subjectKind, subjectId] = form.subject.split(":")
    return {
        kind: form.kind,
        status: statusesOf(form.kind).includes(form.status as JournalEntryStatus) ? form.status : null,
        title: form.title.trim(),
        body: form.body,
        tags: [
            ...new Set(
                form.tags
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter(Boolean),
            ),
        ].slice(0, JOURNAL_LIMITS.tags),
        aliases: form.aliases.map((alias) => ({ ...alias, name: alias.name.trim() })).filter((alias) => alias.name),
        relations: form.relations.map((relation) => ({ ...relation, label: relation.label.trim() })),
        attachments: form.attachments,
        subject: form.subject === NO_SUBJECT ? null : { kind: subjectKind as "character" | "npc", id: subjectId },
        catalog: form.catalog && catalogKindOf(form.kind) === form.catalog.kind ? { kind: form.catalog.kind, id: form.catalog.id } : null,
        sources: form.sources,
        details: detailsOf(form.kind, { ...form.details, steps: form.details.steps.map((step) => ({ ...step, text: step.text.trim() })).filter((step) => step.text) }),
        timeline: form.timeline ? { order: Number.parseInt(form.timelineOrder, 10) || 0, label: form.timelineLabel.trim() } : null,
        visibility: { mode: form.mode, memberIds: form.mode === "members" ? form.memberIds : [] },
    }
}

const at = (ms: number | null) => (ms === null ? "" : ` · ${formatSourceAt(ms)}`)

/** Editor do mestre: salvar já vale para quem vê a entrada. Conflito (409) mantém o texto e avisa. */
export function JournalEntryEditor({ campaignId, entryId, entry, start, played = true, members, onClose, onSaved }: { campaignId: string; /** Nulo = entrada nova. */ entryId: string | null; /** Já carregada por quem abriu; o texto a editar vem sempre do servidor. */ entry: JournalEntryDto | null; start: JournalEntryEditorStart; /** O que se registra aqui já foi jogado: capítulo e acontecimento novos nascem marcados. */ played?: boolean; members: JournalMemberOption[]; onClose: () => void; onSaved?: (id: string) => void }) {
    const draft = useCampaignJournalDraft(campaignId, entryId)
    if (entryId && draft.isLoading) {
        return (
            <GlassModal open onOpenChange={(open) => !open && onClose()}>
                <GlassModalContent size="lg">
                    <GlassModalTitle>{entry ? `Editar “${entry.title}”` : "Editar entrada"}</GlassModalTitle>
                    <GlassModalDescription>Carregando a entrada…</GlassModalDescription>
                    <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden />
                </GlassModalContent>
            </GlassModal>
        )
    }
    if (entryId && (draft.isError || !draft.data)) {
        return (
            <GlassModal open onOpenChange={(open) => !open && onClose()}>
                <GlassModalContent size="lg">
                    <GlassModalTitle>Editar entrada</GlassModalTitle>
                    <GlassModalDescription role="alert">{apiErrorMessage(draft.error, "Não foi possível abrir esta entrada.")}</GlassModalDescription>
                    <GlassModalFooter className="mt-4">
                        <Button variant="ghost" onClick={onClose}>
                            Fechar
                        </Button>
                        <Button onClick={() => void draft.refetch()}>Tentar de novo</Button>
                    </GlassModalFooter>
                </GlassModalContent>
            </GlassModal>
        )
    }
    // A chave não inclui a revisão: recarregar a entrada (realtime, conflito) não apaga o que o mestre está digitando.
    return <EditorForm key={draft.data?.id ?? "new"} campaignId={campaignId} draft={draft.data ?? null} start={start} played={played} members={members} onClose={onClose} onSaved={onSaved} onReload={async () => (await draft.refetch()).data?.revision ?? null} />
}

function EditorForm({ campaignId, draft, start, played, members, onClose, onSaved, onReload }: { campaignId: string; draft: JournalEntryDraftDto | null; start: JournalEntryEditorStart; played: boolean; members: JournalMemberOption[]; onClose: () => void; onSaved?: (id: string) => void; onReload: () => Promise<number | null> }) {
    const actions = useCampaignJournalActions(campaignId)
    const subjects = useCampaignJournalSubjects(campaignId, true)
    const [initial] = useState(() => formOf(start.kind, draft, start.prefill))
    const [form, setForm] = useState(initial)
    // Revisão em que o mestre começou a editar: só muda quando ele escolhe carregar a versão atual após um conflito.
    const [revision, setRevision] = useState(draft?.revision ?? 0)
    const [conflict, setConflict] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [discard, setDiscard] = useState(false)
    /** Dados dos badges: os do rascunho e os que o mestre escolheu ou criou desde que abriu. */
    const [mentions, setMentions] = useState<readonly JournalMentionDto[]>(draft?.mentions ?? NO_MENTIONS)
    const learn = useCallback((mention: JournalMentionDto) => setMentions((current) => (current.some((item) => item.id === mention.id) ? current : [...current, mention])), [])
    const mentionOf = (id: string) => mentions.find((mention) => mention.id === id)
    const self = draft?.id
    const relate = useCallback(
        (entry: JournalMentionDto, label = "") => {
            learn(entry)
            setForm((current) => (entry.id === self || current.relations.some((relation) => relation.entryId === entry.id) || current.relations.length >= JOURNAL_LIMITS.relations ? current : { ...current, relations: [...current.relations, { entryId: entry.id, label, id: randomId() }] }))
        },
        [learn, self],
    )
    const { relations } = form
    const targets = useMemo(
        () => ({
            addRelation: (entry: Pick<JournalMentionDto, "id" | "kind" | "title">) => {
                if (entry.id === self) return void toast.info("Uma entrada não se relaciona com ela mesma.")
                if (relations.some((relation) => relation.entryId === entry.id)) return void toast.info(`“${entry.title}” já está nas relações.`)
                if (relations.length >= JOURNAL_LIMITS.relations) return void toast.info(`Uma entrada aceita até ${JOURNAL_LIMITS.relations} relações.`)
                relate({ status: null, portraitUrl: null, ...entry })
                toast.success(`“${entry.title}” entrou nas relações.`)
            },
        }),
        [relate, relations, self],
    )
    const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }))
    const changed = JSON.stringify(form) !== JSON.stringify(initial)
    useUpdateHold("journal", changed)
    const [leaving, setLeaving] = useCloseGuard(changed)
    const pending = actions.createEntry.isPending || actions.updateEntry.isPending
    const statuses = statusesOf(form.kind)
    const fact = isStoryFact(form.kind, form.timeline)
    // Uma missão ligada ao plano também pode já ter acontecido: a marca continua à vista para o mestre poder tirá-la.
    const story = fact || Boolean(draft?.happened)
    const happened = form.happened ?? (played && fact)
    const close = () => (changed ? setDiscard(true) : onClose())
    const save = () => {
        setError(null)
        const done = {
            onSuccess: ({ id, removedLinks, unseen, visibility }: JournalEntryDraftDto) => {
                if (removedLinks?.length) toast.info(`Ficaram só como texto, porque não existem nesta campanha nem no catálogo: ${removedLinks.join(", ")}.`)
                if (visibility.mode !== "master" && unseen.length) toast.info(`Quem lê esta entrada ainda não vê o registro destes nomes, que aparecem sem link: ${unseen.join(", ")}.`)
                onClose()
                onSaved?.(id)
            },
            onError: (failure: unknown) => {
                setConflict(isJournalConflict(failure))
                if (!isJournalConflict(failure)) setError(apiErrorMessage(failure, "Não foi possível salvar a entrada."))
            },
        }
        const input = { ...inputOf(form), ...(story ? { happened } : {}) }
        if (draft) actions.updateEntry.mutate({ id: draft.id, revision, input }, done)
        else actions.createEntry.mutate(input, done)
    }
    const missingMembers = form.mode === "members" && form.memberIds.length === 0
    const catalogKind = catalogKindOf(form.kind)
    const renamed = nameKey(form.title) !== nameKey(draft?.title ?? "")
    const matches = useWorldMatches(campaignId, form.title, isWorldKind(form.kind) && renamed)
    const sameName = renamed ? (matches.data ?? []).filter((match) => match.id !== draft?.id) : []

    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="xl" className="max-h-[90dvh] overflow-auto" data-testid="journal-entry-editor">
                <GlassModalTitle>{draft ? "Editar entrada" : "Nova entrada"}</GlassModalTitle>
                <GlassModalDescription>{draft?.pending ? "Os jogadores ainda leem o texto anterior desta entrada. Salve para eles receberem o de agora." : "O que você salvar vale na hora para quem vê a entrada."}</GlassModalDescription>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <div className="space-y-1">
                        <Label>Tipo</Label>
                        <Select value={form.kind} onValueChange={(value) => setForm((current) => ({ ...current, kind: value as JournalEntryKind, status: null }))}>
                            <SelectTrigger aria-label="Tipo da entrada">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {JOURNAL_ENTRY_KINDS.map((kind) => (
                                    <SelectItem key={kind} value={kind}>
                                        {JOURNAL_ENTRY_KIND_LABELS[kind]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    {statuses.length > 0 && (
                        <div className="space-y-1">
                            <Label>Situação</Label>
                            <GlassSelector
                                options={[{ value: "", label: "Sem situação" }, ...statuses.map((status) => ({ value: status as string, label: JOURNAL_STATUS_LABELS[status] }))]}
                                value={form.status ?? ""}
                                onChange={(value) => set("status", (value as string) ? (value as JournalEntryStatus) : null)}
                                size="sm"
                                layoutId="journal-editor-status"
                            />
                        </div>
                    )}
                    <div className="space-y-1 md:col-span-2">
                        <Label htmlFor="journal-entry-title">Título</Label>
                        <Input id="journal-entry-title" value={form.title} maxLength={JOURNAL_LIMITS.title} onChange={(event) => set("title", event.target.value)} />
                        {sameName.length > 0 && (
                            <p className="text-xs text-amber-300" role="status" data-testid="journal-editor-matches">
                                Já existe {sameName.map((match) => `“${match.title}” (${JOURNAL_ENTRY_KIND_LABELS[match.kind]})`).join(", ")}. Salve só se for outra entidade com o mesmo nome.
                            </p>
                        )}
                    </div>
                    <div className="space-y-1 md:col-span-2">
                        <MentionTargetsContext.Provider value={targets}>
                            <JournalMarkdownEditor campaignId={campaignId} id="journal-entry-body" label="Texto" value={form.body} maxLength={JOURNAL_LIMITS.body} mentions={mentions} images={draft?.images} catalogImages={draft?.catalogImages} entryBlocks identify={{ entryId: self ?? null, related: relations.map((relation) => relation.entryId), onRelate: relate }} onMention={learn} onChange={(body) => set("body", body)} />
                        </MentionTargetsContext.Provider>
                        <p className="text-[11px] text-white/50">Quem não vê uma entrada citada lê só o nome dela, sem link.</p>
                    </div>
                    <div className="space-y-2 md:col-span-2">
                        <Label>Apelidos</Label>
                        {form.aliases.length > 0 && (
                            <ul className="space-y-1.5">
                                {form.aliases.map((alias, index) => (
                                    <li key={index} className="flex flex-wrap items-center gap-2">
                                        <Input className="h-8 max-w-64" aria-label={`Apelido ${index + 1}`} value={alias.name} maxLength={JOURNAL_LIMITS.alias} onChange={(event) => set("aliases", form.aliases.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)))} />
                                        <label className="flex items-center gap-2 text-xs">
                                            <Checkbox checked={alias.secret} onCheckedChange={(secret) => set("aliases", form.aliases.map((item, i) => (i === index ? { ...item, secret } : item)))} aria-label={`Apelido ${index + 1} só para o mestre`} />
                                            Só mestre
                                        </label>
                                        <Button size="icon" variant="ghost" onClick={() => set("aliases", form.aliases.filter((_, i) => i !== index))} aria-label={`Remover apelido ${index + 1}`}>
                                            <X aria-hidden />
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {form.aliases.length < JOURNAL_LIMITS.aliases && (
                            <Button size="sm" variant="outline" onClick={() => set("aliases", [...form.aliases, { name: "", secret: true }])}>
                                Adicionar apelido
                            </Button>
                        )}
                        <p className="text-[11px] text-white/50">Os jogadores nunca recebem um apelido só do mestre: onde aparecer no texto, eles veem “{HIDDEN_ALIAS}”.</p>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="journal-entry-tags">Marcadores (separados por vírgula)</Label>
                        <Input id="journal-entry-tags" value={form.tags} onChange={(event) => set("tags", event.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <Label>Personagem ou NPC</Label>
                        <Select value={form.subject} onValueChange={(value) => set("subject", value)}>
                            <SelectTrigger aria-label="Personagem ou NPC da entrada">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={NO_SUBJECT}>Nenhum</SelectItem>
                                {(subjects.data ?? []).map((subject) => {
                                    const value = `${subject.kind}:${subject.id}`
                                    const taken = subject.entry && subject.entry.id !== draft?.id && value !== initial.subject ? subject.entry.title : null
                                    return (
                                        <SelectItem key={value} value={value} disabled={taken !== null}>
                                            {subject.name} ({subject.kind === "npc" ? "NPC" : "Personagem"}){taken !== null && ` · já em “${taken}”`}
                                        </SelectItem>
                                    )
                                })}
                                {form.subject !== NO_SUBJECT && !(subjects.data ?? []).some((subject) => `${subject.kind}:${subject.id}` === form.subject) && <SelectItem value={form.subject}>Vínculo atual</SelectItem>}
                            </SelectContent>
                        </Select>
                    </div>
                    {catalogKind && (
                        <div className="space-y-1 md:col-span-2">
                            <Label>Origem no catálogo (só você vê)</Label>
                            <CatalogPicker key={catalogKind} kind={catalogKind} value={form.catalog?.kind === catalogKind ? form.catalog : null} onChange={(value) => set("catalog", value)} />
                        </div>
                    )}
                    <JournalMentionsProvider mentions={mentions} catalogImages={draft?.catalogImages}>
                        <EntryDetailsFields campaignId={campaignId} kind={form.kind} self={self} value={form.details} onChange={(change) => setForm((current) => ({ ...current, details: { ...current.details, ...change } }))} onMention={learn} monsters={draft?.monsters} mapName={draft?.mapName ?? null} />
                        <MentionDrop className="space-y-2 md:col-span-2" onDrop={({ entry }) => (entry ? targets.addRelation(entry) : toast.info("As relações aceitam só entradas da campanha."))}>
                            <Label>Relações</Label>
                            {form.relations.length > 0 && (
                                <ul className="space-y-1.5" aria-label="Relações da entrada">
                                    {form.relations.map((relation, index) => {
                                        const mention = mentionOf(relation.entryId)
                                        const title = mention?.title ?? "Registro removido"
                                        const change = (next: Partial<Relation>) => set("relations", form.relations.map((item, i) => (i === index ? { ...item, ...next } : item)))
                                        return (
                                            <li key={relationKey(relation)} className="flex flex-wrap items-center gap-2">
                                                <span className="min-w-32 flex-1">
                                                    <JournalMentionBadge campaignId={campaignId} id={relation.entryId} kind={mention?.kind ?? null} label={title} />
                                                    {relation.until && <span className="ml-2 text-xs text-white/50">Encerrada</span>}
                                                </span>
                                                <Select value={relation.type ?? NO_NATURE} onValueChange={(value) => change({ type: isRelationType(value) ? value : undefined })}>
                                                    <SelectTrigger className="h-8 w-44" aria-label={`Natureza da relação com ${title}`}>
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value={NO_NATURE}>{UNTYPED_RELATION}</SelectItem>
                                                        {RELATION_TYPES.map((type) => (
                                                            <SelectItem key={type} value={type}>
                                                                {RELATION_TYPE_LABELS[type]}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <Input
                                                    className="h-8 max-w-48"
                                                    placeholder="Rótulo (ex.: aliado)"
                                                    aria-label={`Rótulo da relação com ${title}`}
                                                    value={relation.label}
                                                    maxLength={JOURNAL_LIMITS.relationLabel}
                                                    onChange={(event) => change({ label: event.target.value })}
                                                />
                                                <CheckboxField className="text-xs" checked={!!relation.hidden} label={`Relação com ${title} só para o mestre`} onChange={(hidden) => change({ hidden: hidden || undefined })}>
                                                    Só mestre
                                                </CheckboxField>
                                                <Button size="icon" variant="ghost" onClick={() => set("relations", form.relations.filter((_, i) => i !== index))} aria-label={`Remover relação com ${title}`}>
                                                    <X aria-hidden />
                                                </Button>
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                            {form.relations.length < JOURNAL_LIMITS.relations && (
                                <MentionField campaignId={campaignId} exclude={[...form.relations.map((relation) => relation.entryId), ...(self ? [self] : [])]} label="Relacionar com outra entrada" placeholder="Busque ou arraste uma menção para cá…" onPick={(entry) => relate(entry)} />
                            )}
                        </MentionDrop>
                    </JournalMentionsProvider>
                    <div className="space-y-1 md:col-span-2">
                        <Label>Imagens</Label>
                        <AttachmentPicker campaignId={campaignId} value={form.attachments} onChange={(ids) => set("attachments", ids)} />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                        <Label>Fontes</Label>
                        {form.sources.length > 0 && (
                            <ul className="flex flex-wrap gap-1.5">
                                {form.sources.map((source, index) => (
                                    <li key={sourceKey(source)} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-xs">
                                        {source.kind === "play" ? <NotebookPen className="h-3 w-3" aria-hidden /> : <Mic className="h-3 w-3" aria-hidden />} {source.kind === "play" ? "Sessão registrada" : "Sessão gravada"}
                                        {at(source.at)}
                                        <button type="button" className="rounded-full p-0.5 hover:bg-white/10" onClick={() => set("sources", form.sources.filter((_, i) => i !== index))} aria-label="Remover fonte">
                                            <X className="h-3 w-3" aria-hidden />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {form.sources.length < JOURNAL_LIMITS.sources && <SourcePicker campaignId={campaignId} value={form.sources} onAdd={(source) => set("sources", [...form.sources, source])} />}
                    </div>
                    <div className="space-y-2 md:col-span-2">
                        <label className="flex items-center gap-2 text-sm">
                            <Checkbox checked={form.timeline} onCheckedChange={(checked) => set("timeline", checked)} aria-label="Mostrar na cronologia" />
                            Mostrar na cronologia
                        </label>
                        {form.timeline && (
                            <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
                                <Input type="number" aria-label="Ordem na cronologia" value={form.timelineOrder} onChange={(event) => set("timelineOrder", event.target.value)} />
                                <Input aria-label="Data ou marco (ex.: Dia 3, inverno)" placeholder="Data ou marco (ex.: Dia 3, inverno)" value={form.timelineLabel} maxLength={JOURNAL_LIMITS.timelineLabel} onChange={(event) => set("timelineLabel", event.target.value)} />
                            </div>
                        )}
                        {story && (
                            <label className="flex items-center gap-2 text-sm">
                                <Checkbox checked={happened} onCheckedChange={(checked) => set("happened", checked)} aria-label="Já aconteceu na história" />
                                Já aconteceu na história
                            </label>
                        )}
                    </div>
                    <div className="space-y-2 md:col-span-2">
                        <Label>Quem vê</Label>
                        <GlassSelector options={JOURNAL_VISIBILITY_MODES.map((mode) => ({ value: mode, label: JOURNAL_VISIBILITY_LABELS[mode] }))} value={form.mode} onChange={(value) => set("mode", value as JournalVisibilityMode)} size="sm" layoutId="journal-editor-visibility" />
                        {form.mode === "members" && (
                            <div className="grid gap-1.5 sm:grid-cols-2" role="group" aria-label="Destinatários">
                                {members.length === 0 && <p className="text-xs text-white/50">Nenhum jogador na campanha ainda.</p>}
                                {members.map((member) => (
                                    <label key={member.memberId} className="flex items-center gap-2 text-sm">
                                        <Checkbox
                                            checked={form.memberIds.includes(member.memberId)}
                                            onCheckedChange={(checked) => set("memberIds", checked ? [...form.memberIds, member.memberId] : form.memberIds.filter((id) => id !== member.memberId))}
                                            aria-label={member.name}
                                        />
                                        {member.name}
                                    </label>
                                ))}
                            </div>
                        )}
                        {missingMembers ? (
                            <p className="text-xs text-amber-300">Escolha ao menos um destinatário.</p>
                        ) : (
                            <p className="text-xs text-white/60" data-testid="journal-editor-audience">
                                {AUDIENCE_HINTS[form.mode]}
                            </p>
                        )}
                    </div>
                </div>
                {conflict && (
                    <div className="mt-3 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200" role="alert" data-testid="journal-editor-conflict">
                        Esta entrada mudou em outra aba. Seu texto continua aqui; confirme para salvar por cima da versão atual.
                        <Button
                            size="sm"
                            variant="outline"
                            className="ml-2"
                            onClick={() =>
                                void onReload().then((current) => {
                                    if (current === null) return
                                    setRevision(current)
                                    setConflict(false)
                                })
                            }
                        >
                            Usar a versão atual como base
                        </Button>
                    </div>
                )}
                {error && (
                    <p className="mt-3 text-xs text-destructive" role="alert">
                        {error}
                    </p>
                )}
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={close} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button onClick={save} disabled={pending || !form.title.trim() || missingMembers || form.body.length > JOURNAL_LIMITS.body} data-testid="journal-entry-save">
                        {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog open={discard || !!leaving} onOpenChange={(open) => !open && (setDiscard(false), setLeaving(null))} title="Descartar alterações?" description="O que você mudou nesta entrada será perdido." confirmLabel="Descartar" variant="destructive" onConfirm={() => (onClose(), leaving?.())} />
        </GlassModal>
    )
}

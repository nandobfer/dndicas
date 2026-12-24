"use client"

import { useState } from "react"
import { ArrowDownUp, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import type { NetworkActions, NetworkAnswer } from "../../hooks/useCampaignNetwork"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { isRelationType, RELATION_TYPE_LABELS, RELATION_TYPES, UNTYPED_RELATION, type RelationType } from "../../journal/relations"
import type { JournalMemberOption } from "../../journal/types"
import { linkAudience, pairKey } from "../../network/graph"
import type { LinkChanges } from "../../network/schema"
import type { NetworkDto, NetworkLinkDto, NetworkNodeDto, NetworkSessionDto } from "../../network/types"
import { CheckboxField } from "../CheckboxField"
import { useUnsavedGuard } from "../preparation/useUnsavedGuard"
import type { NetworkDialog } from "./network-context"
import { audienceText, linkSentence, NATURE_VISUALS, NodePortrait, sessionText } from "./network-ui"
import { NodePicker } from "./NetworkToolbar"

const NONE = "nenhuma"

interface Form {
    from: string
    to: string | null
    type: RelationType | null
    label: string
    context: string
    mutual: boolean
    doubtful: boolean
    hidden: boolean
    since: string | null
    until: string | null
}

type FormDialog = Extract<NetworkDialog, { type: "create" }> | { type: "edit" | "change"; link: NetworkLinkDto }

function formOf(dialog: FormDialog, sessions: readonly NetworkSessionDto[]): Form {
    if (dialog.type === "create") return { from: dialog.from, to: dialog.to, type: null, label: "", context: "", mutual: false, doubtful: false, hidden: false, since: null, until: null }
    const { from, to, type, label, context, mutual, doubtful, hidden, since, until } = dialog.link
    const ends = { from, to, mutual, hidden: Boolean(hidden) }
    // O vínculo novo começa em branco: repetir o texto do antigo contaria a história errada.
    if (dialog.type === "change") return { ...ends, type: null, label: "", context: "", doubtful: false, since: sessions.at(-1)?.id ?? null, until: null }
    return { ...ends, type, label, context, doubtful, since: since?.session ?? null, until: until?.session ?? null }
}

function SessionSelect({ label, value, empty, sessions, onChange }: { label: string; value: string | null; /** O que quer dizer não escolher; ausente, é obrigatório. */ empty?: string; sessions: readonly NetworkSessionDto[]; onChange: (id: string | null) => void }) {
    return (
        <div className="space-y-1.5">
            <span className="block text-xs font-semibold">{label}</span>
            <Select value={value ?? NONE} onValueChange={(next) => onChange(next === NONE ? null : next)}>
                <SelectTrigger aria-label={label}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {empty && <SelectItem value={NONE}>{empty}</SelectItem>}
                    {[...sessions].reverse().map((session) => (
                        <SelectItem key={session.id} value={session.id}>
                            {sessionText(session)}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}

function End({ label, node, nodes, exclude, onPick }: { label: string; node: NetworkNodeDto | undefined; nodes: readonly NetworkNodeDto[]; exclude: string | null; /** Ausente: não muda. */ onPick?: (id: string) => void }) {
    const content = (
        <>
            {node && <NodePortrait node={node} className="size-7" />}
            <span className="min-w-0 truncate">{node?.title ?? "Escolher entidade"}</span>
        </>
    )
    return (
        <div className="min-w-0 space-y-1.5">
            <span className="block text-xs font-semibold">{label}</span>
            {onPick ? (
                <NodePicker
                    modal
                    nodes={nodes}
                    selected={node?.id ?? null}
                    exclude={exclude}
                    label={`Buscar entidade: ${label}`}
                    onPick={(picked) => onPick(picked.id)}
                    trigger={
                        <Button type="button" variant="outline" className="h-11 w-full justify-start" aria-label={`${label}: ${node?.title ?? "escolher entidade"}`}>
                            {content}
                        </Button>
                    }
                />
            ) : (
                <p className="flex h-11 items-center gap-2 text-sm">{content}</p>
            )}
        </div>
    )
}

interface DialogProps {
    data: NetworkDto
    members: readonly JournalMemberOption[]
    actions: NetworkActions
    onClose: () => void
    /** O par gravado, para abrir o painel dele. */
    onSaved: (pair: string | null) => void
}

const TITLES = { create: "Novo vínculo", edit: "Editar vínculo", change: "Registrar mudança" } as const

function RelationForm({ dialog, data, members, actions, onClose, onSaved }: DialogProps & { dialog: FormDialog }) {
    const kind: keyof typeof TITLES = dialog.type
    const [initial] = useState(() => formOf(dialog, data.sessions))
    const [form, setForm] = useState(initial)
    // O mesmo id em toda tentativa: reenviar não cria dois vínculos.
    const [id] = useState(randomId)
    const nodes = new Map(data.nodes.map((node) => [node.id, node]))
    const revisionOf = (entry: string) => nodes.get(entry)?.master?.revision ?? 0
    /** A revisão que o mestre viu ao abrir. Depois de um conflito, vale a de agora. */
    const [seen, setSeen] = useState<Record<string, number>>(() => Object.fromEntries(data.nodes.map((node) => [node.id, node.master?.revision ?? 0])))
    const [error, setError] = useState<string | null>(null)
    const [discard, setDiscard] = useState(false)
    const dirty = JSON.stringify(form) !== JSON.stringify(initial)
    const [leaving, setLeaving] = useUnsavedGuard(dirty)
    const set = (change: Partial<Form>) => setForm((before) => ({ ...before, ...change }))
    const close = () => !actions.busy && (dirty ? setDiscard(true) : onClose())

    const { from, to } = form
    const [source, target] = [nodes.get(from), to ? nodes.get(to) : undefined]
    const invalid = !source || !target || (kind === "change" && !form.since)
    const audience = source?.master && target?.master ? audienceText(linkAudience(source.master.visibility, target.master.visibility, form.hidden), members) : null

    function send(): Promise<NetworkAnswer> {
        const revision = seen[from] ?? revisionOf(from)
        const fields = { type: form.type, label: form.label.trim(), context: form.context.trim(), mutual: form.mutual, doubtful: form.doubtful, hidden: form.hidden }
        if (dialog.type === "create") return actions.create(revision, { id, from, to: to!, ...fields, since: form.since, until: form.until })
        if (dialog.type === "change") return actions.turn(dialog.link, revision, { id, session: form.since!, ...(to !== dialog.link.to ? { to: to! } : {}), ...fields })
        // Só o que o mestre mudou: o que outra aba gravou no resto do vínculo continua.
        const all = { ...fields, since: form.since, until: form.until }
        return actions.update(dialog.link, revision, Object.fromEntries(Object.entries(all).filter(([name, value]) => value !== initial[name as keyof Form])) as LinkChanges)
    }
    async function save() {
        if (invalid || actions.busy) return
        if (kind === "edit" && !dirty) return onClose()
        setError(null)
        const answer = await send()
        if (answer.ok) {
            toast.success(kind === "edit" ? "Vínculo atualizado." : kind === "change" ? "Mudança registrada." : "Vínculo criado.")
            return onSaved(pairKey(from, to!))
        }
        setSeen({})
        setError(answer.message)
    }

    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="xl" className="max-h-[90dvh] overflow-auto" data-testid="network-dialog">
                <GlassModalTitle>{TITLES[kind]}</GlassModalTitle>
                <GlassModalDescription>{dialog.type === "change" ? `“${linkSentence(dialog.link, (entry) => nodes.get(entry)?.title ?? "")}” termina na sessão escolhida, e o vínculo abaixo começa nela. O antigo continua na história.` : "O vínculo vale na hora para quem vê as duas entidades."}</GlassModalDescription>
                <form
                    className="mt-4 space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        void save()
                    }}
                >
                    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                        <End label="De" node={source} nodes={data.nodes} exclude={to} onPick={kind === "create" ? (from) => set({ from }) : undefined} />
                        {kind === "create" ? (
                            <Button type="button" size="icon" variant="ghost" aria-label="Inverter o sentido" disabled={!to} onClick={() => to && set({ from: to, to: from })}>
                                <ArrowDownUp className="sm:rotate-90" aria-hidden />
                            </Button>
                        ) : (
                            <span aria-hidden />
                        )}
                        <End label="Para" node={target} nodes={data.nodes} exclude={from} onPick={kind === "edit" ? undefined : (to) => set({ to })} />
                    </div>
                    <CheckboxField checked={form.mutual} onChange={(mutual) => set({ mutual })}>
                        Vale nos dois sentidos
                    </CheckboxField>
                    <div className="grid items-end gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <span className="block text-xs font-semibold">Natureza</span>
                            <Select value={form.type ?? NONE} onValueChange={(value) => set({ type: isRelationType(value) ? value : null })}>
                                <SelectTrigger aria-label="Natureza do vínculo">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={NONE}>{UNTYPED_RELATION}</SelectItem>
                                    {RELATION_TYPES.map((type) => {
                                        const { icon: Icon, color } = NATURE_VISUALS[type]
                                        return (
                                            <SelectItem key={type} value={type}>
                                                <span className="flex items-center gap-2">
                                                    <Icon className="size-4" style={{ color }} aria-hidden /> {RELATION_TYPE_LABELS[type]}
                                                </span>
                                            </SelectItem>
                                        )
                                    })}
                                </SelectContent>
                            </Select>
                        </div>
                        <Field id="network-label" label="Descrição curta">
                            <Input id="network-label" value={form.label} maxLength={JOURNAL_LIMITS.relationLabel} placeholder="Ex.: irmã de" onChange={(event) => set({ label: event.target.value })} />
                        </Field>
                    </div>
                    <Field id="network-context" label="Contexto">
                        <Textarea id="network-context" rows={3} value={form.context} maxLength={JOURNAL_LIMITS.relationContext} placeholder="Como começou, o que está em jogo…" onChange={(event) => set({ context: event.target.value })} />
                    </Field>
                    {kind === "change" && data.sessions.length === 0 ? (
                        <p className="text-sm text-amber-200">A campanha ainda não tem sessões jogadas. Edite o vínculo atual em vez de registrar uma mudança.</p>
                    ) : (
                        data.sessions.length > 0 && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <SessionSelect label={kind === "change" ? "Mudou na sessão" : "Começou em"} value={form.since} empty={kind === "change" ? undefined : "Não registrado"} sessions={data.sessions} onChange={(since) => set({ since })} />
                                {kind !== "change" && <SessionSelect label="Terminou em" value={form.until} empty="Continua valendo" sessions={data.sessions} onChange={(until) => set({ until })} />}
                            </div>
                        )
                    )}
                    <div className="space-y-2">
                        <CheckboxField checked={form.doubtful} onChange={(doubtful) => set({ doubtful })}>
                            Não confirmada: é suspeita ou boato
                        </CheckboxField>
                        <CheckboxField checked={form.hidden} onChange={(hidden) => set({ hidden })}>
                            Só mestre: os jogadores não recebem este vínculo
                        </CheckboxField>
                        {audience && (
                            <p role="status" className="text-xs text-white/60">
                                {audience}
                            </p>
                        )}
                    </div>
                    {error && (
                        <p role="alert" className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-200">
                            {error} O que você escreveu continua aqui: confira e salve de novo.
                        </p>
                    )}
                    <GlassModalFooter>
                        <Button type="button" variant="ghost" disabled={actions.busy} onClick={close}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={invalid || actions.busy}>
                            {actions.busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar
                        </Button>
                    </GlassModalFooter>
                </form>
            </GlassModalContent>
            <ConfirmDialog
                open={discard || leaving !== null}
                onOpenChange={(open) => {
                    if (open) return
                    setDiscard(false)
                    setLeaving(null)
                }}
                title="Descartar o vínculo?"
                description="O que você escreveu aqui se perde."
                confirmLabel="Descartar"
                variant="destructive"
                onConfirm={() => {
                    onClose()
                    leaving?.()
                }}
            />
        </GlassModal>
    )
}

function RemoveLink({ link, data, actions, onClose, onSaved }: DialogProps & { link: NetworkLinkDto }) {
    const nameOf = (id: string) => data.nodes.find((node) => node.id === id)?.title ?? ""
    const revision = data.nodes.find((node) => node.id === link.from)?.master?.revision ?? 0
    const [error, setError] = useState<string | null>(null)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Excluir vínculo?"
            description={`“${linkSentence(link, nameOf)}” some do mapa e da história, como se nunca tivesse existido. Se ele acabou na história, volte e registre a mudança ou o fim.`}
            confirmLabel="Excluir"
            variant="destructive"
            pending={actions.busy}
            onConfirm={async () => {
                const answer = await actions.remove(link, revision)
                if (!answer.ok) return setError(answer.message)
                toast.success("Vínculo excluído.")
                const pair = pairKey(link.from, link.to)
                onSaved(data.links.some((other) => other.id !== link.id && pairKey(other.from, other.to) === pair) ? pair : null)
            }}
        >
            {error && (
                <p role="alert" className="text-sm text-amber-200">
                    {error}
                </p>
            )}
        </ConfirmDialog>
    )
}

export function RelationDialog({ dialog, ...props }: DialogProps & { dialog: NetworkDialog }) {
    return dialog.type === "remove" ? <RemoveLink link={dialog.link} {...props} /> : <RelationForm dialog={dialog as FormDialog} {...props} />
}

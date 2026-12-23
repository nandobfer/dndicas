"use client"

import { useEffect, useId, useRef, useState } from "react"
import { ArrowRight, Lock, LockOpen, PencilLine, RotateCcw, Save, Sparkles, TriangleAlert, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { cn } from "@/lib/utils"
import { CHAPTER_LIMITS, CHAPTER_PART_LABELS, isCast, type ChapterAlert } from "../../../chapters/constants"
import type { ChapterPartDto } from "../../../chapters/dto"
import { partEditSchema } from "../../../chapters/schema"
import { differing, partEdit, partKindLabel, partTitle } from "../../../chapters/view"
import { STRUCTURE_LIMITS } from "../../../structure/constants"
import { usePreparationNavigation } from "../preparation-navigation"
import { TargetChoice } from "../structure/ProposalPanel"
import { useChapter } from "./chapter-context"
import { PartCompare, PartContentView, PartFields } from "./part-fields"

const ALERTS: Record<ChapterAlert, string> = {
    reference: "A IA citou algo que não existe. O trecho virou texto simples: confira e salve.",
    gone: "A preparação nova não trouxe mais isto. Ficou porque você já tinha mexido.",
    single: "Só um caminho leva a esta descoberta. Se o grupo não passar por ele, fica sem ela.",
}
const CHANGED = "Isto mudou enquanto você escrevia. Seu texto continua aqui: confira e salve de novo."
const notice = "flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100"

const STATES: Record<string, readonly [string, string]> = {
    rejected: ["Recusado", "border-white/15 text-white/50"],
    choose: ["Falta escolher", "border-amber-400/40 bg-amber-500/10 text-amber-100"],
    new: ["Novo", "border-white/20 text-white/75"],
    update: ["Atualização sugerida", "border-amber-400/40 bg-amber-500/10 text-amber-100"],
    lived: ["Já aconteceu", "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"],
    removed: ["Você tirou do plano", "border-white/15 text-white/50"],
    changed: ["No plano, com o seu texto", "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"],
    same: ["No plano", "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"],
}
const stateOf = (part: ChapterPartDto) => (part.status === "rejected" ? "rejected" : part.status === "pending" ? (isCast(part.kind) && part.target === null ? "choose" : "new") : part.update && part.place !== "lived" && part.place !== "removed" ? "update" : part.place)

export function PartBadge({ part }: { part: ChapterPartDto }) {
    const [text, tone] = STATES[stateOf(part)]!
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", tone)}>
            {part.locked && <Lock className="size-3" aria-label="Bloqueado" />} {text}
        </span>
    )
}

export function PartAlerts({ part }: { part: ChapterPartDto }) {
    return part.alerts.map((alert) => (
        <p key={alert} className={notice}>
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {ALERTS[alert]}
        </p>
    ))
}

export function PartPanel({ part, focus, onClose, className }: { part: ChapterPartDto; focus: boolean; onClose: () => void; className?: string }) {
    const { dto, editable, running, busy, command, drafts, setDraft, showItem } = useChapter()
    const navigation = usePreparationNavigation()
    const heading = useRef<HTMLHeadingElement>(null)
    const [error, setError] = useState<string | null>(null)
    const [redoing, setRedoing] = useState(false)
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        if (!focus) return
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "nearest" })
        // Só ao abrir a parte.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const pending = part.status === "pending"
    const timed = dto.config.minutes !== null
    const base = JSON.stringify(part.content)
    const draft = pending && editable ? drafts.get(part.id) : undefined
    const id = `part-heading-${part.id}`
    const leave = () => {
        setDraft(part.id, null)
        setError(null)
    }
    const save = async () => {
        if (!draft || saving) return
        // Outra janela mudou esta parte: a primeira vez só avisa, e salvar de novo é escolha dele.
        if (draft.base && draft.base !== base) {
            setDraft(part.id, { ...draft, base })
            return setError(CHANGED)
        }
        const parsed = partEditSchema.safeParse(partEdit(draft.form, part.content))
        if (!parsed.success) {
            const issue = parsed.error.issues[0]!
            if (issue.path[0] === "title") return setError("Dê um nome a isto.")
            if (issue.path[0] === "minutes") return setError(`Use de 5 a ${CHAPTER_LIMITS.minutes.max} minutos.`)
            if (issue.code === "too_big") return setError(issue.path[0] === "segments" ? `Cada parágrafo aceita até ${STRUCTURE_LIMITS.segment.toLocaleString("pt-BR")} caracteres.` : "Há um texto ou uma lista maior do que o permitido.")
            return setError("Preencha ou remova os textos vazios.")
        }
        setError(null)
        setSaving(true)
        const result = await command({ type: "edit", id: part.id, changes: parsed.data })
        setSaving(false)
        if (result === "saved") leave()
        else if (result === "conflict") {
            // O aviso já saiu: o conteúdo que chegar agora não recusa de novo.
            setDraft(part.id, { ...draft, base: "" })
            setError(CHANGED)
        }
    }
    const news = pending && part.news ? part.original : null
    const update = part.status === "approved" && part.place !== "removed" && part.place !== "lived" ? part.update : null
    return (
        <section
            aria-labelledby={id}
            data-testid="part-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                onClose()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs text-white/50">{partKindLabel(part)}</p>
                    <h3 ref={heading} id={id} tabIndex={-1} className="scroll-mt-28 break-words text-base font-semibold outline-none">
                        {partTitle(part)}
                    </h3>
                    <PartBadge part={part} />
                </div>
                {editable && part.status !== "rejected" && (
                    <Button size="icon" variant="ghost" aria-pressed={part.locked} aria-label={part.locked ? "Desbloquear" : "Bloquear: a IA não mexe mais"} title={part.locked ? "Desbloquear" : "Bloquear: a IA não mexe mais"} disabled={busy} onClick={() => void command({ type: "lock", id: part.id, locked: !part.locked })}>
                        {part.locked ? <Lock className="text-primary" aria-hidden /> : <LockOpen aria-hidden />}
                    </Button>
                )}
                <Button size="icon" variant="ghost" aria-label="Fechar detalhes" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3" inert={saving}>
                {draft && draft.base && draft.base !== base && (
                    <p role="alert" className={notice}>
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Isto mudou depois que você começou a escrever. Seu texto continua aqui.
                    </p>
                )}
                <PartAlerts part={part} />
                {draft ? (
                    <PartFields
                        part={part}
                        timed={timed}
                        form={draft.form}
                        picked={draft.picked}
                        onChange={(change, picked) => {
                            setError(null)
                            setDraft(part.id, { ...draft, form: { ...draft.form, ...change }, picked: picked ? [...draft.picked, picked] : draft.picked })
                        }}
                    />
                ) : (
                    <>
                        {update && (
                            <section aria-label="Atualização sugerida" className="space-y-3 rounded-xl border border-amber-400/25 p-3">
                                <p className="text-xs text-white/70">{part.place === "changed" ? "Você mudou isto no plano, e a preparação nova trouxe outra versão." : "A preparação nova trouxe outra versão."}</p>
                                <PartCompare part={part} fields={differing(part.content, update)} before={part.content} after={update} labels={["No plano", "Novo"]} />
                                {editable && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" variant={part.takes ? "default" : "outline"} aria-pressed={part.takes} disabled={busy} onClick={() => void command({ type: "take", id: part.id, take: true })}>
                                            Usar o novo
                                        </Button>
                                        <Button size="sm" variant={part.takes ? "outline" : "default"} aria-pressed={!part.takes} disabled={busy} onClick={() => void command({ type: "take", id: part.id, take: false })}>
                                            Ficar com o do plano
                                        </Button>
                                    </div>
                                )}
                            </section>
                        )}
                        {news && (
                            <section aria-label="Versão nova da IA" className="space-y-3 rounded-xl border border-amber-400/25 p-3">
                                <p className="text-xs text-white/70">A IA escreveu uma versão nova. A sua continua valendo.</p>
                                <PartCompare part={part} fields={differing(part.content, news)} before={part.content} after={news} labels={["O seu", "Novo"]} />
                                {editable && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" disabled={busy} onClick={() => void command({ type: "edit", id: part.id, changes: {} })}>
                                            Ficar com o meu
                                        </Button>
                                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void command({ type: "revert", id: part.id })}>
                                            Usar o novo
                                        </Button>
                                    </div>
                                )}
                            </section>
                        )}
                        {pending && isCast(part.kind) && <TargetChoice item={part} kindLabel={CHAPTER_PART_LABELS[part.kind]} records={dto.records} editable={editable} busy={busy} onChoose={(target) => void command({ type: "target", id: part.id, target })} hint="O capítulo passa a citar este registro. O texto dele continua como está." />}
                        <PartContentView part={part} timed={timed} />
                        {pending && part.original && !part.news && editable && (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void command({ type: "revert", id: part.id })}>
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
                <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3 empty:hidden">
                    {pending && editable && (
                        <>
                            <Button size="sm" variant="outline" onClick={() => setDraft(part.id, { chapterId: dto.run.chapterId, form: {}, picked: [], base })}>
                                <PencilLine aria-hidden /> Editar
                            </Button>
                            {!part.locked && (
                                <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => setRedoing(true)}>
                                    <Sparkles aria-hidden /> Refazer
                                </Button>
                            )}
                            <Button size="sm" variant="ghost" className="ml-auto text-red-300 hover:text-red-200" disabled={busy} onClick={() => void command({ type: "reject", ids: [part.id] })}>
                                Recusar
                            </Button>
                        </>
                    )}
                    {editable && (part.status === "rejected" || part.place === "removed") && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void command({ type: "reopen", id: part.id })}>
                            <RotateCcw aria-hidden /> Trazer de volta
                        </Button>
                    )}
                    {part.status === "approved" && part.place !== "removed" && (
                        <Button size="sm" variant="outline" onClick={() => (part.entryId ? navigation?.go({ area: "mundo", record: part.entryId }) : showItem(part.kind === "milestone" ? part.id : dto.run.chapterId))}>
                            {part.entryId ? "Abrir no Mundo" : "Ver na linha do tempo"} <ArrowRight aria-hidden />
                        </Button>
                    )}
                    {running && dto.run.redoing === part.id && <p className="text-xs text-white/60">A IA está refazendo isto.</p>}
                </footer>
            )}
            {redoing && <RedoPartDialog part={part} onClose={() => setRedoing(false)} />}
        </section>
    )
}

function RedoPartDialog({ part, onClose }: { part: ChapterPartDto; onClose: () => void }) {
    const { redo, busy } = useChapter()
    const [guidance, setGuidance] = useState("")
    const id = useId()
    const confirm = async () => {
        if ((await redo(part.id, guidance.trim())) !== "failed") onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && !busy && onClose()} title={`Refazer “${partTitle(part)}”?`} description="Só isto é escrito de novo, com um novo pedido à IA. O que você editou é mantido, e a versão nova aparece ao lado." confirmLabel="Refazer" pending={busy} onConfirm={() => void confirm()}>
            <div className="space-y-1.5">
                <Label htmlFor={id}>O que deve mudar (opcional)</Label>
                <Textarea id={id} rows={3} maxLength={CHAPTER_LIMITS.guidance} value={guidance} placeholder="Ex.: mais tensa, e com uma saída sem combate." onChange={(event) => setGuidance(event.target.value)} />
            </div>
        </ConfirmDialog>
    )
}

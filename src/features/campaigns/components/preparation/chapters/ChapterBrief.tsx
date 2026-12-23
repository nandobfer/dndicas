"use client"

import { useState } from "react"
import { CalendarRange, ClipboardList, Flag, PencilLine, Plus, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { randomId } from "@/lib/random-id"
import { isLived, mergeCommands, moveCommands, sessionUnits, splitCommands } from "../../../chapters/sessions"
import { canPrepare, durationText, runNotice } from "../../../chapters/view"
import type { JournalMentionDto } from "../../../journal/types"
import { applyPlan, PlanError } from "../../../plan/commands"
import { PLAN_LIMITS, PLAN_SECTION_LABELS, PLAN_SECTIONS, SESSION_SIZE_LABELS } from "../../../plan/constants"
import type { PlanBlock, PlanCommand } from "../../../plan/schema"
import type { PlanContent, PlanNode } from "../../../plan/types"
import { JournalMarkdownEditor } from "../../journal/editor/JournalMarkdownEditor"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { JournalBody } from "../../journal/JournalBody"
import { usePreparationNavigation } from "../preparation-navigation"
import { useTimeline, useTimelineActions, useTimelineChapters } from "../timeline/timeline-context"
import { Section } from "../timeline/timeline-ui"
import { SessionBoard, type BoardSession } from "./SessionBoard"

export interface ChapterBriefProps {
    node: PlanNode
    /** Com o que o mestre ainda não salvou. */
    brief: readonly PlanBlock[]
    known: ReadonlyMap<string, JournalMentionDto>
    onChange: (brief: PlanBlock[], picked?: JournalMentionDto) => void
}

/** O capítulo preparado, dentro do painel dele: lê, muda e organiza as sessões. O texto espera o Salvar do painel (DND-129). */
export function ChapterBrief({ node, brief, known, onChange }: ChapterBriefProps) {
    const { tree, facts } = useTimeline()
    const { editable } = useTimelineActions()
    const chapters = useTimelineChapters()
    const [editing, setEditing] = useState<string | null>(null)
    const [organizing, setOrganizing] = useState(false)
    const run = chapters?.runs.get(node.id)
    const notice = run ? runNotice(run) : null
    const preparable = chapters?.editable && canPrepare(node, facts) && notice !== "running"
    const sessions = tree.childrenOf(node.id).some((child) => child.kind === "session")
    const put = (block: PlanBlock, picked?: JournalMentionDto) => onChange(brief.map((row) => (row.id === block.id ? block : row)), picked)
    return (
        <>
            {(preparable || run || sessions) && (
                <Section title="Preparação" hint={preparable && !run && !brief.length ? "A IA propõe situações, elenco, pistas, marcos e sessões. Você revisa antes de aplicar." : undefined}>
                    <div className="flex flex-wrap gap-1.5">
                        {run && (
                            <Button type="button" size="sm" variant={notice === "ready" ? "default" : "outline"} onClick={() => chapters!.review(node.id)}>
                                {notice === "ready" ? "Revisar preparação" : notice === "running" ? "Acompanhar preparação" : "Abrir preparação"}
                            </Button>
                        )}
                        {preparable && (
                            <Button type="button" size="sm" variant={run ? "outline" : "default"} onClick={() => chapters!.prepare([node.id])}>
                                <Sparkles aria-hidden /> {run ? "Preparar de novo" : "Preparar capítulo"}
                            </Button>
                        )}
                        {sessions && (
                            <Button type="button" size="sm" variant="outline" onClick={() => setOrganizing(true)}>
                                <CalendarRange aria-hidden /> {editable ? "Organizar sessões" : "Ver sessões"}
                            </Button>
                        )}
                    </div>
                </Section>
            )}
            {PLAN_SECTIONS.map((section) => {
                const blocks = brief.filter((block) => block.section === section)
                return (
                    blocks.length > 0 && (
                        <Section key={section} title={PLAN_SECTION_LABELS[section]}>
                            <ul className="space-y-2">
                                {blocks.map((block) => (
                                    <li key={block.id} id={`plan-block-${block.id}`} tabIndex={-1} className="scroll-mt-[calc(var(--site-header-bottom,0px)_+_1rem)] rounded-lg border border-white/10 p-2 outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                                        {editable && editing === block.id ? (
                                            <BlockFields block={block} known={known} onChange={put} onRemove={() => onChange(brief.filter((row) => row.id !== block.id))} onClose={() => setEditing(null)} />
                                        ) : (
                                            <BlockText block={block} known={known} onEdit={editable ? () => setEditing(block.id) : undefined} />
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )
                )
            })}
            {organizing && <SessionsDialog chapter={node} onClose={() => setOrganizing(false)} />}
        </>
    )
}

const nameOf = (block: PlanBlock) => block.title || PLAN_SECTION_LABELS[block.section]

function Entry({ id, known }: { id: string; known: ChapterBriefProps["known"] }) {
    const { campaign } = useTimelineActions()
    const entry = known.get(id)
    return entry ? <JournalMentionBadge campaignId={campaign.id} id={id} kind={entry.kind} label={entry.title} /> : <span className="text-xs text-white/50">Registro removido</span>
}

function BlockText({ block, known, onEdit }: { block: PlanBlock; known: ChapterBriefProps["known"]; onEdit?: () => void }) {
    const { campaign } = useTimelineActions()
    const mentions = [...known.values()]
    /** Quem participa já se apresenta pela menção; um trecho sem título começa no texto. */
    const title = block.entryId && known.get(block.entryId)?.title === block.title ? "" : block.title
    const body = block.text && (
        <JournalBody campaignId={campaign.id} mentions={mentions}>
            {block.text}
        </JournalBody>
    )
    const headed = Boolean(title || block.entryId)
    return (
        <div className="space-y-2">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                    {title && <p className="break-words font-medium text-white">{title}</p>}
                    {block.entryId && <Entry id={block.entryId} known={known} />}
                    {!headed && body}
                </div>
                {onEdit && (
                    <Button type="button" size="icon" variant="ghost" className="-my-1 size-8 pointer-coarse:size-10" aria-label={`Editar “${nameOf(block)}”`} onClick={onEdit}>
                        <PencilLine aria-hidden />
                    </Button>
                )}
            </div>
            {headed && body}
            {block.ways.length > 0 && (
                <div className="space-y-1">
                    <p className="text-xs text-white/55">{block.section === "revelation" ? "Formas de descobrir" : "Abordagens"}</p>
                    <ul className="space-y-1.5">
                        {block.ways.map((way) => (
                            <li key={way.id} className="space-y-1 border-l-2 border-primary/50 pl-2">
                                <JournalBody campaignId={campaign.id} mentions={mentions}>
                                    {way.text}
                                </JournalBody>
                                {way.entryId && !way.text.includes(way.entryId) && <Entry id={way.entryId} known={known} />}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}

function BlockFields({ block, known, onChange, onRemove, onClose }: { block: PlanBlock; known: ChapterBriefProps["known"]; onChange: (block: PlanBlock, picked?: JournalMentionDto) => void; onRemove: () => void; onClose: () => void }) {
    const { campaign } = useTimelineActions()
    const mentions = [...known.values()]
    const way = block.section === "revelation" ? "Forma de descobrir" : "Abordagem"
    const id = `block-${block.id}`
    return (
        <div className="space-y-3">
            <Field id={`${id}-title`} label="Título">
                <Input id={`${id}-title`} autoFocus value={block.title} maxLength={PLAN_LIMITS.title} onChange={(event) => onChange({ ...block, title: event.target.value })} />
            </Field>
            <JournalMarkdownEditor campaignId={campaign.id} id={`${id}-text`} label="Texto" value={block.text} maxLength={PLAN_LIMITS.block} mentions={mentions} compact identify={false} onChange={(text) => onChange({ ...block, text })} onMention={(entry) => onChange(block, entry)} />
            {(block.section === "situation" || block.section === "revelation") && (
                <ol className="space-y-2">
                    {block.ways.map((row, i) => (
                        <li key={row.id} className="flex items-start gap-1">
                            <div className="min-w-0 flex-1">
                                <JournalMarkdownEditor campaignId={campaign.id} id={`${id}-${row.id}`} label={`${way} ${i + 1}`} value={row.text} maxLength={PLAN_LIMITS.way} mentions={mentions} compact identify={false} onChange={(text) => onChange({ ...block, ways: block.ways.map((other) => (other.id === row.id ? { ...row, text } : other)) })} onMention={(entry) => onChange(block, entry)} />
                            </div>
                            <Button type="button" size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Remover ${way.toLowerCase()} ${i + 1}`} onClick={() => onChange({ ...block, ways: block.ways.filter((other) => other.id !== row.id) })}>
                                <X aria-hidden />
                            </Button>
                        </li>
                    ))}
                    {block.ways.length < PLAN_LIMITS.ways && (
                        <li>
                            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...block, ways: [...block.ways, { id: randomId(), text: "", entryId: null }] })}>
                                <Plus aria-hidden /> {way}
                            </Button>
                        </li>
                    )}
                </ol>
            )}
            <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={onClose}>
                    Fechar edição
                </Button>
                <Button type="button" size="sm" variant="ghost" className="text-red-300 hover:text-red-200" onClick={onRemove}>
                    Remover trecho
                </Button>
            </div>
        </div>
    )
}

/** Leva ao roteiro da sessão, na área Sessões (DND-130). */
export function OpenScript({ sessionId }: { sessionId: string }) {
    const navigation = usePreparationNavigation()
    if (!navigation) return null
    return (
        <Button type="button" size="sm" variant="outline" onClick={() => navigation.go({ area: "sessoes", script: sessionId })}>
            <ClipboardList aria-hidden /> Abrir roteiro
        </Button>
    )
}

/** O que uma sessão prevê: o tempo, se o mestre disse quanto o grupo joga, e as situações e marcos em ordem. */
export function SessionPlan({ node }: { node: PlanNode }) {
    const { content } = useTimeline()
    const { open } = useTimelineActions()
    const { session } = node
    if (!session) return null
    const estimate = session.minutes ? `Cerca de ${durationText(session.minutes)}` : session.size && `Sessão ${SESSION_SIZE_LABELS[session.size].toLowerCase()}`
    const units = sessionUnits(content, node.id)
    return (
        <Section title="O que a sessão prevê" hint={estimate || undefined}>
            <ol className="space-y-1">
                {units.map((unit) => (
                    <li key={unit.id}>
                        <button type="button" className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-white/10 pointer-coarse:min-h-11" onClick={() => open(unit.child ? unit.id : node.parentId)}>
                            {unit.child ? <Flag className="size-3 shrink-0 text-primary" aria-hidden /> : <span aria-hidden className="mx-[3px] size-1.5 shrink-0 rounded-full bg-white/50" />}
                            <span className="min-w-0 flex-1 break-words">{unit.title}</span>
                            {unit.minutes !== null && <span className="shrink-0 text-xs text-white/50">{durationText(unit.minutes)}</span>}
                        </button>
                    </li>
                ))}
            </ol>
        </Section>
    )
}

/** As sessões do plano, com as mesmas ações da proposta. Aqui cada mudança vale na hora. */
function SessionsDialog({ chapter, onClose }: { chapter: PlanNode; onClose: () => void }) {
    const { content, tree, facts } = useTimeline()
    const { editable, open, run, unsaved } = useTimelineActions()
    const target = useTimelineChapters()?.target ?? null
    const [busy, setBusy] = useState(false)
    const nodes = tree.childrenOf(chapter.id).filter((node) => node.kind === "session")
    const sessions = nodes.map(
        (node): BoardSession => ({
            id: node.id,
            title: node.title,
            summary: node.summary,
            minutes: node.session?.minutes ?? null,
            size: node.session?.size ?? null,
            covers: sessionUnits(content, node.id).map(({ id, title, minutes }) => ({ id, title, minutes, milestone: tree.byId.get(id)?.kind === "milestone" })),
            fixed: isLived(content, node.id, facts),
        }),
    )
    const act = async (build: () => PlanCommand[]) => {
        let commands: PlanCommand[]
        try {
            commands = build()
        } catch (error) {
            if (!(error instanceof PlanError)) throw error
            toast.error(error.message)
            return false
        }
        setBusy(true)
        const result = await run(commands)
        setBusy(false)
        return result === "saved"
    }
    const merge = async (id: string) => {
        const next = nodes[nodes.findIndex((node) => node.id === id) + 1]
        if (next && [id, next.id].some((each) => unsaved.has(each))) {
            toast.error("Há texto não salvo numa destas sessões. Salve ou descarte antes de unir.")
            return false
        }
        return act(() => mergeCommands(content, id, facts))
    }
    const move = (id: string, index: number) =>
        act(() => {
            const step = index > nodes.findIndex((node) => node.id === id) ? 1 : -1
            const commands: PlanCommand[] = []
            let now: PlanContent = content
            for (let at = nodes.findIndex((node) => node.id === id); at !== index; at += step) {
                const next = moveCommands(now, id, step, facts)
                commands.push(...next)
                now = applyPlan(now, next)
            }
            return commands
        })
    const show = (id: string) => {
        onClose()
        if (tree.byId.has(id)) return open(id)
        // A situação está no próprio painel do capítulo, atrás desta janela.
        requestAnimationFrame(() => {
            const block = document.getElementById(`plan-block-${id}`)
            block?.scrollIntoView({ block: "nearest" })
            block?.focus({ preventScroll: true })
        })
    }
    return (
        <GlassModal open onOpenChange={(next) => !next && onClose()}>
            <GlassModalContent size="xl" data-testid="chapter-sessions">
                <GlassModalHeader>
                    <GlassModalTitle>Sessões de “{chapter.title}”</GlassModalTitle>
                    <GlassModalDescription>{editable ? "Una, divida ou mude a ordem. Os marcos acompanham a sessão deles." : "O que cada sessão prevê."}</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4">
                    <SessionBoard
                        sessions={sessions}
                        target={target}
                        editable={editable}
                        busy={busy}
                        onMerge={merge}
                        onSplit={(id, at) => act(() => splitCommands(content, id, at, { id: randomId(), title: `${tree.byId.get(id)!.title.slice(0, PLAN_LIMITS.title - 15)} (continuação)` }, facts))}
                        onMove={move}
                        onOpen={show}
                        onEdit={show}
                    />
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Check, ClipboardCheck, EyeOff, Mic, Pencil, PencilLine, RotateCcw, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/lib/utils"
import { copiedFrom, improvisedId } from "../../../../divergence/compare"
import { CONFIDENCE_LABELS, IMPACT_LABELS, MATCH_WAY_LABELS, MATCH_WAYS, UNIT_STATE_LABELS, type MatchWay } from "../../../../divergence/constants"
import type { Affected, Divergence, FactMatch, FactSource } from "../../../../divergence/types"
import { useEntryMoments } from "../../../../hooks/useCampaignJournal"
import { useCampaignJournalEntry } from "../../../../hooks/useJournalMentions"
import { PLAN_KIND_LABELS } from "../../../../plan/constants"
import { playDate, type PlayWhen } from "../../../../play/when"
import { campaignRoutes } from "../../../../routes"
import { EntryDetails } from "../../../journal/EntryDetails"
import { JournalBody } from "../../../journal/JournalBody"
import { EntryStatusChip } from "../../../journal/journal-ui"
import { CheckboxField } from "../../../CheckboxField"
import { usePreparationNavigation } from "../../preparation-navigation"
import { useTimeline, useTimelineActions } from "../timeline-context"
import { Section } from "../timeline-ui"
import { GhostBadge } from "./CompareMarks"
import { DivergenceChips } from "./DivergenceList"
import type { ComparisonView } from "./useTimelineComparison"
import { relationText } from "../../../../journal/relations"

const PIECE_LABELS = { situation: "Situação", clue: "Pista", encounter: "Encontro" } as const
const kindLabel = (kind: Affected["kind"]) => (kind in PIECE_LABELS ? PIECE_LABELS[kind as keyof typeof PIECE_LABELS] : PLAN_KIND_LABELS[kind as keyof typeof PLAN_KIND_LABELS])
const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const nightDate = ({ startedAt, when }: { startedAt: number; when?: PlayWhen }) => playDate(startedAt, when, day)
const moment = (at: number) => new Date(at).toLocaleTimeString("pt-BR")
const BY: Record<Divergence["by"], string> = { rule: "Encontrada pelas regras, a partir da sua revisão.", ai: "Sugerida pela IA: confira antes de contar com ela.", master: "Segue a correção que você fez." }

interface FrameProps {
    title: string
    trail: ReactNode
    onClose: () => void
    className?: string
    children: ReactNode
}
function Frame({ title, trail, onClose, className, children }: FrameProps) {
    const heading = useRef<HTMLHeadingElement>(null)
    useEffect(() => {
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "nearest" })
    }, [])
    return (
        <section
            aria-label={title}
            data-testid="divergence-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                onClose()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                    <h3 ref={heading} tabIndex={-1} className="scroll-mt-28 break-words text-base font-semibold outline-none">
                        {title}
                    </h3>
                    {trail}
                </div>
                <Button size="icon" variant="ghost" aria-label="Fechar detalhes" onClick={onClose}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">{children}</div>
        </section>
    )
}

/** Causa, fonte, efeito e o que o mestre pode dizer sobre uma divergência. */
export function DivergencePanel({ view, onClose, className }: { view: ComparisonView; onClose: () => void; className?: string }) {
    const row = view.opened
    if (!row) return null
    const night = view.data.nights.find((item) => item.id === row.nightId)
    const state = row.unitId ? view.data.states[row.unitId] : undefined
    const matches = row.factIds.flatMap((id) => view.data.matches.find((match) => match.factId === id) ?? [])
    return (
        <Frame title={row.title} trail={<DivergenceChips divergence={row} />} onClose={onClose} className={className}>
            {row.changed && (
                <p className="flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> O fato mudou desde a sua decisão. Confira se ela ainda vale.
                </p>
            )}
            <section aria-label="Causa" className="space-y-1.5">
                <h4 className="text-xs font-semibold text-white/80">Causa</h4>
                <p className="break-words">{row.cause}</p>
                <Sources sources={row.sources} />
            </section>
            <Section title="Efeito">
                <p className="break-words">{row.effect}</p>
                {state && <p className="text-xs text-white/60">Situação do item: {UNIT_STATE_LABELS[state].toLowerCase()}.</p>}
            </Section>
            {row.affected.length > 0 && (
                <Section title="O que isso alcança">
                    <ul className="space-y-1.5">
                        {row.affected.map((item) => (
                            <AffectedItem key={item.unitId} item={item} view={view} />
                        ))}
                    </ul>
                </Section>
            )}
            <CheckboxField checked={view.chained} onChange={view.setChained} className="text-xs">
                Destacar só esta cadeia
            </CheckboxField>
            {row.entryId && night?.analysisId && <ThenAndNow entryId={row.entryId} session={night.analysisId} date={nightDate(night)} />}
            <Section title="Certeza">
                <p className="text-xs text-white/70">
                    {CONFIDENCE_LABELS[row.confidence]}. {BY[row.by]}
                </p>
                {row.uncertainties.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 text-xs text-white/70">
                        {row.uncertainties.map((text) => (
                            <li key={text}>{text}</li>
                        ))}
                    </ul>
                )}
            </Section>
            {matches.length > 0 && (
                <Section title="A que item do plano corresponde" hint="Corrigir aqui não marca nada como acontecido no diário.">
                    <ul className="space-y-2">
                        {matches.map((match) => (
                            <MatchEditor key={match.factId} match={match} view={view} />
                        ))}
                    </ul>
                </Section>
            )}
            <Verdicts row={row} view={view} />
        </Frame>
    )
}

/** Um improviso ou um item que saiu do plano: só leitura. */
export function GhostPanel({ view, id, onClose, className }: { view: ComparisonView; id: string; onClose: () => void; className?: string }) {
    const { tree, compare } = useTimeline()
    const node = tree.byId.get(id)
    const kind = compare?.ghosts.get(id)
    if (!node || !kind) return null
    const step = view.comparison.trail.find((row) => row.nodeId === id)?.step
    const night = view.data.nights.find((row) => row.id === step?.nightId)
    const match = view.data.matches.find((row) => row.factId === step?.factId)
    const now = copiedFrom(id) && tree.byId.get(copiedFrom(id)!)
    const place = now && (now.parentId ? tree.byId.get(now.parentId)?.title : null)
    const when = night ? ` em “${night.title}”, ${nightDate(night)},` : ""
    const text = {
        improvised: `Aconteceu${when} e não estava no plano.`,
        removed: step ? `Aconteceu${when} e já não está no plano atual.` : "Aqui a história aconteceu, mas este lugar já não está no plano atual.",
        original: now ? `Era assim no plano original. Hoje é “${now.title}”${place ? `, em “${place}”` : ""}.` : "Estava no plano original e já não está no plano atual.",
    }[kind]
    const about = view.data.divergences.filter((row) => row.unitId === id || row.factIds.some((fact) => improvisedId(fact) === id))
    return (
        <Frame title={node.title} trail={<span className="text-xs"><GhostBadge kind={kind} /></span>} onClose={onClose} className={className}>
            <p className="text-white/80">{text}</p>
            {node.summary && <p className="whitespace-pre-line break-words text-white/70">{node.summary}</p>}
            {match && (
                <Section title="A que item do plano corresponde" hint="Corrigir aqui não marca nada como acontecido no diário.">
                    <ul>
                        <MatchEditor match={match} view={view} />
                    </ul>
                </Section>
            )}
            {about.length > 0 && (
                <Section title="Divergências">
                    <ul className="space-y-1.5">
                        {about.map((row) => (
                            <li key={row.key}>
                                <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => view.open(row.key)}>
                                    {row.title}
                                </button>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}
        </Frame>
    )
}

export function Sources({ sources }: { sources: readonly FactSource[] }) {
    const { campaign } = useTimelineActions()
    const windowed = usePreparationNavigation()?.windowed
    // Dentro da janela da mesa, sair dela perderia a mesa.
    const away = windowed ? { target: "_blank", rel: "noreferrer" } : {}
    const links = new Map(
        sources.flatMap((source): [string, { href: string; text: string; spoken: boolean }][] => {
            if (source.recordingId) return [[`${source.recordingId}:${source.at}`, { href: `${campaignRoutes.recording(campaign.id, source.recordingId)}${source.at ? `?at=${source.at}` : ""}`, text: source.at ? `Fala às ${moment(source.at)}` : "Sessão gravada", spoken: true }]]
            return source.analysisId ? [[source.analysisId, { href: campaignRoutes.analysis(campaign.id, source.analysisId), text: "Revisão da sessão", spoken: false }]] : []
        }),
    )
    if (!links.size) return null
    return (
        <ul aria-label="Fontes" className="flex flex-wrap gap-1.5 text-xs">
            {[...links].map(([key, { href, text, spoken }]) => (
                <li key={key}>
                    <Link href={href} {...away} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/70 hover:text-white">
                        {spoken ? <Mic className="size-3" aria-hidden /> : <ClipboardCheck className="size-3" aria-hidden />} {text}
                    </Link>
                </li>
            ))}
        </ul>
    )
}

function AffectedItem({ item, view }: { item: Affected; view: ComparisonView }) {
    const { open } = useTimelineActions()
    const navigation = usePreparationNavigation()
    const home = view.data.pieces.find((piece) => piece.id === item.unitId)?.nodeId ?? item.unitId
    return (
        <li className="space-y-1 rounded-lg border border-white/10 bg-black/20 p-2">
            <button type="button" onClick={() => open(home)} className="break-words text-left font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                {item.title}
            </button>
            <p className="text-xs text-white/60">
                {kindLabel(item.kind)} · efeito {item.direct ? "direto" : "indireto"} · {IMPACT_LABELS[item.impact].toLowerCase()}
            </p>
            {item.chain.length > 0 && (
                <ol aria-label="Como chega até aqui" className="space-y-0.5 text-xs text-white/70">
                    {item.chain.map((step, index) => (
                        <li key={index}>
                            {step.how} <span className="text-white">{step.title}</span>
                        </li>
                    ))}
                </ol>
            )}
            {item.handled ? (
                <p className="text-xs text-emerald-200">Você já tratou isto.</p>
            ) : (
                item.impact === "review" &&
                view.data.canEdit &&
                navigation && (
                    <Button size="sm" variant="ghost" aria-label={`Ajustar ${item.title}`} onClick={() => navigation.go({ adjust: item.unitId })}>
                        <PencilLine aria-hidden /> Ajustar este item
                    </Button>
                )
            )}
            {item.why && (
                <p className="text-xs text-violet-200">
                    IA, {CONFIDENCE_LABELS[item.why.confidence].toLowerCase()}: {item.why.text}
                </p>
            )}
        </li>
    )
}

interface Target {
    id: string
    title: string
    trail: string
}
const TARGET_KEYS: (keyof Target)[] = ["title", "trail"]

function MatchEditor({ match, view }: { match: FactMatch; view: ComparisonView }) {
    const { compare } = useTimeline()
    const [way, setWay] = useState<MatchWay>(match.way)
    const { data, actions } = view
    const nodes = compare?.plan.nodes ?? []
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const targets: Target[] = [
        ...nodes.map((node) => ({ id: node.id, title: node.title, trail: [PLAN_KIND_LABELS[node.kind], byId.get(node.parentId ?? "")?.title].filter(Boolean).join(" · ") })),
        ...data.pieces.map((piece) => ({ id: piece.id, title: piece.title, trail: [PIECE_LABELS[piece.kind], byId.get(piece.nodeId)?.title].filter(Boolean).join(" · ") })),
    ]
    const chosen = targets.find((target) => target.id === match.unitId)
    const set = (unitId: string | null, next = way) => void actions.run({ path: "matches", revision: match.revision, body: { action: "set", factId: match.factId, unitId, way: next } })
    return (
        <li className="space-y-1.5 rounded-lg border border-white/10 bg-black/20 p-2">
            <p className="break-words font-medium">{match.title}</p>
            <p className="text-xs text-white/60">
                {chosen ? `${MATCH_WAY_LABELS[match.way]}: ${chosen.title}` : match.unitId ? "O item já não está no plano atual" : "Nenhum item do plano"}
                {match.by === "ai" && ` (IA, ${CONFIDENCE_LABELS[match.confidence].toLowerCase()})`}
                {match.by === "master" && " (corrigido por você)"}
            </p>
            {match.why && <p className="text-xs text-white/60">{match.why}</p>}
            {match.changed && <p className="text-xs text-amber-200">O fato mudou desde então.</p>}
            {data.canEdit && (
                <>
                    <OptionTabs<MatchWay>
                        size="xs"
                        aria-label={`Relação de ${match.title} com o plano`}
                        options={MATCH_WAYS.map((value) => ({ value, label: MATCH_WAY_LABELS[value] }))}
                        value={way}
                        disabled={actions.pending}
                        onChange={(next) => {
                            setWay(next)
                            if (chosen) set(chosen.id, next)
                        }}
                    />
                    <div className="flex flex-wrap gap-1">
                        <SearchPicker
                            items={targets}
                            getKey={(item) => item.id}
                            searchKeys={TARGET_KEYS}
                            selectedKey={match.unitId}
                            onPick={(item) => set(item.id)}
                            searchLabel="Buscar item do plano"
                            listLabel="Itens do plano"
                            emptyText="Nenhum item no plano"
                            emptySearchText="Nenhum item encontrado"
                            contentClassName="z-[10001] w-72 max-w-[calc(100vw-1rem)]"
                            renderItem={(item) => (
                                <span className="min-w-0">
                                    <span className="block break-words">{item.title}</span>
                                    <span className="block truncate text-xs text-white/50">{item.trail}</span>
                                </span>
                            )}
                            trigger={
                                <Button type="button" size="sm" variant="outline" disabled={actions.pending} aria-label={`Escolher o item de ${match.title}`}>
                                    <Pencil aria-hidden /> Escolher item
                                </Button>
                            }
                        />
                        {match.unitId && (
                            <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => set(null)}>
                                Nenhum item
                            </Button>
                        )}
                        {match.by === "master" && (
                            <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => void actions.run({ path: "matches", revision: match.revision, body: { action: "clear", factId: match.factId } })}>
                                <RotateCcw aria-hidden /> Desfazer correção
                            </Button>
                        )}
                    </div>
                </>
            )}
        </li>
    )
}

function Verdicts({ row, view: { data, actions } }: { row: Divergence; view: ComparisonView }) {
    if (!data.canEdit) return null
    const decide = (verdict: Divergence["verdict"]) => void actions.run({ path: "verdicts", revision: row.revision, body: { key: row.key, verdict } })
    return (
        <Section title="Sua decisão" hint={row.verdict ? undefined : "O plano não muda. A divergência deixa de pedir atenção na preparação."}>
            <div className="flex flex-wrap gap-1.5">
                {row.verdict ? (
                    <Button size="sm" variant="outline" disabled={actions.pending} onClick={() => decide(null)}>
                        <RotateCcw aria-hidden /> {row.verdict === "dismissed" ? "Desfazer descarte" : "Desfazer reconhecimento"}
                    </Button>
                ) : (
                    <>
                        <Button size="sm" variant="outline" disabled={actions.pending} onClick={() => decide("accepted")}>
                            <Check aria-hidden /> Reconhecer caminho alternativo
                        </Button>
                        <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => decide("dismissed")}>
                            <EyeOff aria-hidden /> Não é uma divergência
                        </Button>
                    </>
                )}
            </div>
        </Section>
    )
}

/** A mesma entrada do diário ao fim da sessão e agora. Só é lida quando o mestre pede. */
function ThenAndNow({ entryId, session, date }: { entryId: string; session: string; date: string }) {
    const [asked, ask] = useState(false)
    return (
        <Section title="Na época × Hoje">
            {asked ? (
                <Epochs entryId={entryId} session={session} date={date} />
            ) : (
                <Button size="sm" variant="outline" onClick={() => ask(true)}>
                    Comparar a ficha
                </Button>
            )}
        </Section>
    )
}

function Epochs({ entryId, session, date }: { entryId: string; session: string; date: string }) {
    const { campaign } = useTimelineActions()
    const [when, setWhen] = useState<"then" | "now">("then")
    const now = useCampaignJournalEntry(campaign.id, entryId)
    const past = useEntryMoments(campaign.id, entryId)
    const failed = now.isError || past.isError
    if (failed)
        return (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-amber-100">
                Não foi possível carregar a ficha.
                <Button size="sm" variant="ghost" onClick={() => void Promise.all([now.refetch(), past.refetch()])}>
                    Tentar de novo
                </Button>
            </p>
        )
    if (!now.data || !past.data) return <Skeleton className="h-20 bg-white/[0.07]" aria-label="Carregando a ficha" />
    const epoch = past.data.sessions.find((row) => row.id === session)?.moment
    const then = past.data.moments.find((row) => row.session === epoch)?.entry
    const entry = when === "now" ? now.data : then
    return (
        <div className="space-y-2">
            <OptionTabs
                size="xs"
                aria-label="Momento da ficha"
                options={[
                    { value: "then", label: `Na época (${date})` },
                    { value: "now", label: "Hoje" },
                ]}
                value={when}
                onChange={setWhen}
            />
            {entry ? (
                <div className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-2">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                        {entry.title} <EntryStatusChip status={entry.status} />
                    </p>
                    <JournalBody campaignId={campaign.id} mentions={entry.mentions} images={entry.images} catalogImages={entry.catalogImages} entry={entry}>
                        {entry.body}
                    </JournalBody>
                    <EntryDetails campaignId={campaign.id} details={entry.details} catalogImages={entry.catalogImages} />
                    {entry.relations.length > 0 && <p className="text-xs text-white/70">Relações: {entry.relations.map((relation) => [relationText(relation), relation.title].filter(Boolean).join(": ")).join("; ")}.</p>}
                </div>
            ) : (
                <p className="text-xs text-white/60">Nada estava registrado até esta sessão.</p>
            )}
        </div>
    )
}

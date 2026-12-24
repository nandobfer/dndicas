"use client"

import { useMemo, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { ArrowLeft, Check, Eye, GitCompareArrows, Loader2, RotateCcw, Sparkles, X } from "lucide-react"
import { WindowMotion } from "@/components/motion/window-motion"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { lostAccess } from "../../../../hooks/useCampaignWorld"
import { useReconcileActions, useReconciliation, type ReconcileActions } from "../../../../hooks/useReconciliation"
import { RECONCILE_FAILURES } from "../../../../reconcile/constants"
import type { ReconcileApplicationDto, ReconcileDto, ReconcileTargetDto } from "../../../../reconcile/dto"
import { relatedTo } from "../../../../reconcile/related"
import { accepted, BATCH, batchable, cardState, groupsOf, leftBehind, scenesOf, toggleScene, waitsProposal, withPlaces } from "../../../../reconcile/view"
import type { Campaign } from "../../../../types"
import { CheckboxField } from "../../../CheckboxField"
import { ReviewSkeleton } from "../../chapters/ChapterReview"
import { costText, plural } from "../../materials/materials-ui"
import { PreparationToolbar } from "../../PreparationToolbar"
import { Fold } from "./Fold"
import { History } from "./History"
import { ReconcileProvider, useReconcile, type AdjustDraft, type ReconcileScreen } from "./reconcile-context"
import { Reusable } from "./Reusable"
import { TargetCard } from "./TargetCard"

export interface ReconcileReviewProps {
    campaign: Campaign
    /** Item a que o mestre veio direto. */
    item: string | null
    drafts: ReadonlyMap<string, AdjustDraft>
    setDraft: ReconcileScreen["setDraft"]
    /** Volta à linha do tempo, com os itens do plano que mudaram. */
    onLeave: (changed: readonly string[]) => void
    onVersion: (version: number) => void
}

/** Ajustes da preparação futura, no lugar da linha do tempo (DND-134): nada entra no plano até o mestre aplicar. */
export function ReconcileReview(props: ReconcileReviewProps) {
    const query = useReconciliation(props.campaign.id)
    const actions = useReconcileActions(props.campaign.id)
    const [touched, setTouched] = useState<readonly string[]>([])
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    return (
        <WindowMotion>
            <section aria-label="Ajustes da preparação" data-testid="reconcile-review" className="space-y-4 text-sm text-white">
                <Button size="sm" variant="ghost" onClick={() => props.onLeave(touched)}>
                    <ArrowLeft aria-hidden /> Linha do tempo
                </Button>
                {data ? (
                    <>
                        {query.isError && (
                            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-amber-100">
                                <span className="mr-auto">Não foi possível atualizar os ajustes. O que está na tela pode estar desatualizado.</span>
                                <Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}>
                                    Tentar de novo
                                </Button>
                            </div>
                        )}
                        <Review {...props} dto={data} actions={actions} refreshing={query.isFetching} onTouched={(ids) => setTouched((before) => [...new Set([...before, ...ids])])} />
                    </>
                ) : query.isError ? (
                    <ErrorState card size="sm" title="Não foi possível abrir os ajustes." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                ) : (
                    <ReviewSkeleton />
                )}
            </section>
        </WindowMotion>
    )
}

function Review({ campaign, item, drafts, setDraft, onVersion, dto, actions, refreshing, onTouched }: ReconcileReviewProps & { dto: ReconcileDto; actions: ReconcileActions; refreshing: boolean; onTouched: (ids: readonly string[]) => void }) {
    const targets = useMemo(() => new Map(dto.targets.map((row) => [row.id, row])), [dto.targets])
    const causes = useMemo(() => new Map(dto.causes.map((row) => [row.mark, row])), [dto.causes])
    /** Vindo de um item da linha do tempo, ele pode ser o próprio lugar, um item dele ou uma cena com vários trechos. */
    const aim = useMemo(() => (item ? (targets.get(item) ?? dto.targets.find((row) => row.nodeId === item)) : undefined), [item, targets, dto.targets])
    const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
    const scope = useMemo(() => {
        const scenes = new Set([...dto.places.flatMap((place) => place.scenes.map((scene) => scene.id)), ...dto.targets.flatMap((row) => row.sceneId ?? [])])
        const known = new Set([...dto.places.map((place) => place.id), ...scenes])
        // Vindo de uma cena, o escopo é só ela.
        const scene = aim ? aim.sceneId : item && scenes.has(item) ? item : null
        const wanted = picked ?? new Set(scene ? [scene] : [...dto.scope, ...(aim ? [aim.placeId] : item && known.has(item) ? [item] : [])])
        return new Set([...wanted].filter((id) => known.has(id)))
    }, [picked, dto.places, dto.targets, dto.scope, aim, item])
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
    const [applying, setApplying] = useState(false)
    const running = dto.run.state === "running"
    const editable = dto.canEdit && campaign.status === "active"
    const { groups, outside } = groupsOf(dto, scope)
    const visible = groups.flatMap((group) => group.rows)
    // Fora do escopo nada muda: o que foi aceito lá espera.
    const ready = accepted(visible)
    const behind = leftBehind(dto)
    const missing = visible.filter(waitsProposal).length
    const selected = visible.filter((row) => chosen.has(row.id) && !row.hold)
    const screen = useMemo<ReconcileScreen>(() => ({ dto, actions, editable, running, causes, targets, drafts, setDraft }), [dto, actions, editable, running, causes, targets, drafts, setDraft])
    // Um item já resolvido leva o rascunho junto; o que não pode mudar agora só o guarda.
    const orphans = [...drafts.keys()].filter((id) => !targets.has(id))
    const nodesOf = (application: ReconcileApplicationDto) => application.changes.flatMap(({ id, placeId, type }) => {
        if (type === "settled") return []
        const nodeId = type === "text" ? targets.get(id)?.nodeId : undefined
        // Um trecho que saiu, ou que já não está na lista, aparece no lugar dele.
        return nodeId ? [nodeId] : [id, placeId]
    })
    const applied = (next: ReconcileDto | null, id = next?.applications[0]?.id) => {
        const application = next?.applications.find((row) => row.id === id)
        if (application) onTouched(nodesOf(application))
        return Boolean(next)
    }
    return (
        <ReconcileProvider value={screen}>
            <PreparationToolbar
                icon={GitCompareArrows}
                title="Ajustes da preparação"
                count={dto.targets.filter((row) => !row.hold).length}
                refreshing={refreshing && !running}
                actions={
                    editable && (
                        <>
                            {dto.run.available && missing > 0 && (
                                <Button size="sm" variant={ready.length ? "outline" : "default"} disabled={running || actions.pending} onClick={() => void actions.run({ path: "propose", body: { places: [...scope] } })}>
                                    <Sparkles aria-hidden /> Propor ajustes com IA
                                </Button>
                            )}
                            <Button size="sm" disabled={!ready.length || actions.pending} onClick={() => setApplying(true)}>
                                <Check aria-hidden /> Aplicar{ready.length > 0 && ` (${ready.length})`}
                            </Button>
                        </>
                    )
                }
            />
            <RunStatus missing={missing} />
            {!editable && (
                <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-white/70">
                    {campaign.status === "active" ? "Só o mestre da campanha pode decidir sobre os ajustes." : "Campanha arquivada: os ajustes estão disponíveis só para consulta."}
                </p>
            )}
            {orphans.length > 0 && (
                <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                    <span className="mr-auto">Você escrevia sobre {plural(orphans.length, ["um item que já não pede ajuste", "itens que já não pedem ajuste"])}.</span>
                    <Button size="sm" variant="ghost" onClick={() => orphans.forEach((id) => setDraft(id, null))}>
                        Descartar o texto
                    </Button>
                </div>
            )}
            <Scope scope={scope} outside={outside} onChange={setPicked} />
            {behind.length > 0 && (
                <section aria-label="Pendências relacionadas" className="space-y-1.5 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-xs text-amber-100">
                    <p>A última aplicação deixou pendências ligadas a ela:</p>
                    <ul className="list-disc space-y-0.5 pl-4">
                        {behind.slice(0, 8).map(({ id, why, target }) => (
                            <li key={id} className="break-words">
                                {target.title || target.label} {why === "link" ? "depende do que mudou" : "tem o mesmo motivo de revisão"}
                            </li>
                        ))}
                    </ul>
                    {behind.length > 8 && <p>E mais {behind.length - 8}.</p>}
                </section>
            )}
            {editable && selected.length > 0 && <Batch rows={selected} onClear={() => setChosen(new Set())} />}
            {groups.length ? (
                <div className="space-y-5">
                    {groups.map(({ place, rows }) => {
                        const free = rows.filter((row) => !row.hold)
                        const on = free.filter((row) => chosen.has(row.id)).length
                        return (
                            <section key={place.id} aria-label={place.title} className="space-y-2">
                                <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <h4 className="min-w-0 break-words text-base font-semibold">{place.title}</h4>
                                    <span className="text-xs text-white/50">{place.kind === "session" ? `Sessão${place.chapter ? ` de “${place.chapter}”` : ""}` : "Capítulo"}</span>
                                    {editable && free.length > 1 && (
                                        <CheckboxField
                                            className="ml-auto text-xs"
                                            label={`Selecionar todos de ${place.title}`}
                                            checked={on === free.length}
                                            onChange={(all) =>
                                                setChosen((before) => {
                                                    const next = new Set(before)
                                                    for (const row of free) if (all) next.add(row.id)
                                                        else next.delete(row.id)
                                                    return next
                                                })
                                            }
                                        >
                                            Selecionar todos
                                        </CheckboxField>
                                    )}
                                </header>
                                <ul className="grid gap-3">
                                    <AnimatePresence initial={false}>
                                        {rows.map((row) => (
                                            <TargetCard
                                                key={row.id}
                                                row={row}
                                                focus={aim?.id === row.id}
                                                selected={chosen.has(row.id)}
                                                onSelect={(on) =>
                                                    setChosen((before) => {
                                                        const next = new Set(before)
                                                        if (on) next.add(row.id)
                                                        else next.delete(row.id)
                                                        return next
                                                    })
                                                }
                                            />
                                        ))}
                                    </AnimatePresence>
                                </ul>
                            </section>
                        )
                    })}
                </div>
            ) : (
                <EmptyState
                    card
                    size="sm"
                    icon={GitCompareArrows}
                    title={outside.length ? "Nada para revisar neste escopo." : "A preparação acompanha a história."}
                    description={outside.length ? "Inclua outros lugares no escopo para ver o que o jogo alcançou neles." : "Quando algo jogado alcançar o que você já preparou, ou você encaminhar um ajuste da Coerência, os itens a revisar aparecem aqui."}
                />
            )}
            <Kept />
            <Reusable onDone={applied} />
            <History onDone={applied} onVersion={onVersion} />
            {applying && <ApplyDialog rows={ready} onClose={() => setApplying(false)} onDone={applied} />}
        </ReconcileProvider>
    )
}

function RunStatus({ missing }: { missing: number }) {
    const { dto, running } = useReconcile()
    const { run } = dto
    const text = running
        ? run.progress && run.progress.done > 0
            ? `Lendo a preparação (${run.progress.done} de ${run.progress.total})…`
            : "Lendo a preparação…"
        : !run.available
          ? RECONCILE_FAILURES.unavailable
          : run.state === "failed" && run.failure
            ? RECONCILE_FAILURES[run.failure]
            : run.left > 0
              ? `${plural(run.left, ["item não coube", "itens não couberam"])} nesta rodada. Peça de novo para continuar.`
              : missing > 0
                ? `${plural(missing, ["item deste escopo ainda não tem", "itens deste escopo ainda não têm"])} proposta. A IA só lê quando você pede.`
                : null
    if (!text && !run.cost.calls) return null
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/70">
            {text && (
                <p role={run.state === "failed" ? "alert" : "status"} className="flex min-w-0 items-center gap-1.5">
                    {running && <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
                    {text}
                </p>
            )}
            {run.cost.calls > 0 && (
                <p className="text-white/50">
                    Nesta rodada: {costText(run.round.usd)}. Na campanha toda: {costText(run.cost.usd)}.
                </p>
            )}
        </div>
    )
}

/** O que entra na revisão. O que fica de fora é avisado, nunca mudado. */
function Scope({ scope, outside, onChange }: { scope: ReadonlySet<string>; outside: ReturnType<typeof groupsOf>["outside"]; onChange: (scope: ReadonlySet<string>) => void }) {
    const { dto } = useReconcile()
    const places = dto.places.filter((place) => place.pending > 0 || scope.has(place.id))
    const add = (ids: readonly string[]) => onChange(withPlaces(scope, dto.targets, ids))
    const scenes = places.flatMap((place) => {
        const rows = scenesOf(dto.targets, place.id)
        const own = rows.some((row) => scope.has(row.id))
        return own || (scope.has(place.id) && rows.length > 1) ? [{ place, rows }] : []
    })
    if (!places.length && !dto.context.length) return null
    return (
        <section aria-label="Escopo" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            {places.length > 0 && (
                <div role="group" aria-label="O que revisar" className="flex flex-wrap gap-1.5">
                    {places.map((place) => {
                        const on = scope.has(place.id)
                        return (
                            <button
                                key={place.id}
                                type="button"
                                aria-pressed={on}
                                onClick={() => {
                                    if (!on) return add([place.id])
                                    const next = new Set(scope)
                                    next.delete(place.id)
                                    onChange(next)
                                }}
                                className={cn("flex min-h-9 max-w-full items-center gap-2 rounded-full border px-3 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", on ? "border-primary/60 bg-primary/15 text-white" : "border-white/10 text-white/60 hover:text-white")}
                            >
                                <span className="min-w-0 truncate">{place.title}</span>
                                <span className="tabular-nums text-white/60" aria-label={plural(place.pending, ["item a revisar", "itens a revisar"])}>
                                    {place.pending}
                                </span>
                            </button>
                        )
                    })}
                </div>
            )}
            {scenes.map(({ place, rows }) => (
                <div key={place.id} role="group" aria-label={`Cenas de ${place.title}`} className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                    <span className="min-w-0 break-words">Só uma cena de {place.title}:</span>
                    {rows.map((scene) => {
                        const on = scope.has(scene.id)
                        return (
                            <button
                                key={scene.id}
                                type="button"
                                aria-pressed={on}
                                onClick={() => onChange(toggleScene(scope, dto, place.id, scene.id))}
                                className={cn("flex min-h-9 max-w-full items-center gap-2 rounded-full border px-3 text-left font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", on ? "border-primary/60 bg-primary/15 text-white" : "border-white/10 hover:text-white")}
                            >
                                <span className="min-w-0 truncate">{scene.title || "Sem nome"}</span>
                                <span className="tabular-nums" aria-label={plural(scene.count, ["item a revisar", "itens a revisar"])}>
                                    {scene.count}
                                </span>
                            </button>
                        )
                    })}
                </div>
            ))}
            {outside.length > 0 && (
                <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-amber-100">
                    <span className="min-w-0 break-words">A história também alcança, fora deste escopo: {outside.map((row) => `${row.title} (${row.count})`).join(", ")}. Nada muda lá.</span>
                    <Button size="sm" variant="ghost" onClick={() => add(outside.map((row) => row.id))}>
                        Incluir tudo
                    </Button>
                </p>
            )}
            {dto.context.length > 0 && <p className="break-words text-xs text-white/60">Ainda não preparados, vão receber o que aconteceu quando você os preparar: {dto.context.slice(0, 8).map((row) => row.title).join(", ")}{dto.context.length > 8 && ` e mais ${dto.context.length - 8}`}.</p>}
        </section>
    )
}

type BatchAction = "accept" | "keep" | "reject"
const BATCH_TEXT: Record<BatchAction, { title: (count: string) => string; description: string; confirm: string }> = {
    accept: { title: (count) => `Aceitar a proposta de ${count}?`, description: "Nada muda na preparação até você aplicar.", confirm: "Aceitar" },
    keep: { title: (count) => `Manter o original de ${count}?`, description: "Eles saem da lista e só voltam se algo novo os alcançar.", confirm: "Manter" },
    reject: { title: (count) => `Rejeitar a proposta de ${count}?`, description: "O texto não muda, e os itens continuam pendentes.", confirm: "Rejeitar" },
}
/** O que está selecionado. O texto escrito pelo mestre nunca entra no aceite em lote. */
function Batch({ rows, onClear }: { rows: readonly ReconcileTargetDto[]; onClear: () => void }) {
    const { actions } = useReconcile()
    const [asking, ask] = useState<BatchAction | null>(null)
    const lists: Record<BatchAction, readonly ReconcileTargetDto[]> = {
        accept: rows.filter(batchable),
        keep: rows,
        reject: rows.filter((row) => ["ready", "conflict", "outdated"].includes(cardState(row))),
    }
    const alone = rows.filter((row) => row.mine && cardState(row) === "ready").length
    const over = rows.length > BATCH
    const confirm = async () => {
        if (await actions.run({ path: "decide", body: { action: asking!, items: lists[asking!].map(({ id, stamp }) => ({ id, stamp })) } })) onClear()
        ask(null)
    }
    return (
        <div role="group" aria-label="Itens selecionados" className="sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-zinc-950 p-2 text-xs">
            <p role="status" className="mr-auto min-w-0">
                {plural(rows.length, ["selecionado", "selecionados"])}
                {alone > 0 && `. ${plural(alone, ["foi escrito", "foram escritos"])} por você e só ${alone === 1 ? "entra" : "entram"} se aceito um a um`}
                {over && `. Escolha até ${BATCH} por vez`}
            </p>
            <Button size="sm" disabled={!lists.accept.length || over || actions.pending} onClick={() => ask("accept")}>
                <Check aria-hidden /> Aceitar ({lists.accept.length})
            </Button>
            <Button size="sm" variant="outline" disabled={over || actions.pending} onClick={() => ask("keep")}>
                <Eye aria-hidden /> Manter original
            </Button>
            <Button size="sm" variant="ghost" disabled={!lists.reject.length || over || actions.pending} onClick={() => ask("reject")}>
                <X aria-hidden /> Rejeitar
            </Button>
            <Button size="sm" variant="ghost" onClick={onClear}>
                Limpar seleção
            </Button>
            {asking && <ConfirmDialog open onOpenChange={(open) => !open && ask(null)} title={BATCH_TEXT[asking].title(plural(lists[asking].length, ["item", "itens"]))} description={BATCH_TEXT[asking].description} confirmLabel={BATCH_TEXT[asking].confirm} pending={actions.pending} onConfirm={() => void confirm()} />}
        </div>
    )
}

/** O total do que muda, antes de gravar. */
function ApplyDialog({ rows, onClose, onDone }: { rows: readonly ReconcileTargetDto[]; onClose: () => void; onDone: (dto: ReconcileDto | null) => boolean }) {
    const { dto, actions } = useReconcile()
    // O que o mestre confirma é o que ele leu ao abrir.
    const [seen] = useState(rows)
    const batch = seen.slice(0, BATCH)
    const archived = batch.filter((row) => row.item?.action === "archive")
    const ids = new Set(batch.map((row) => row.id))
    const left = relatedTo(batch.map((row) => ({ id: row.id, marks: row.causes.map((cause) => cause.mark) })), dto.targets.filter((row) => !row.hold && !ids.has(row.id)))
    const places = Map.groupBy(batch, (row) => row.placeId)
    const apply = async () => {
        onDone(await actions.run({ path: "apply", body: { items: batch.map(({ id, stamp }) => ({ id, stamp })) } }))
        onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={`Aplicar ${plural(batch.length, ["ajuste", "ajustes"])}?`} description="Entra tudo de uma vez, e uma cópia do que há agora fica nas versões. Você pode desfazer depois." confirmLabel="Aplicar" pending={actions.pending} onConfirm={() => void apply()}>
            <div className="space-y-2 text-sm">
                <ul className="max-h-60 space-y-1 overflow-y-auto">
                    {dto.places.flatMap((place) =>
                        places.has(place.id)
                            ? [
                                  <li key={place.id} className="break-words">
                                      <span className="font-medium">{place.title}:</span> {places.get(place.id)!.map((row) => `${row.title || row.label}${row.item?.action === "archive" ? " (arquivar)" : ""}`).join(", ")}
                                  </li>,
                              ]
                            : [],
                    )}
                </ul>
                {archived.length > 0 && <p className="text-xs text-white/70">{plural(archived.length, ["item sai", "itens saem"])} da preparação. Mapas, imagens e elenco não são apagados.</p>}
                {left.length > 0 && <p className="text-xs text-amber-200">{plural(left.length, ["item ligado a estes continua pendente", "itens ligados a estes continuam pendentes"])}. Você pode tratar depois.</p>}
                {seen.length > BATCH && <p className="text-xs text-amber-200">Entram {BATCH} por vez. Aplique de novo para os outros.</p>}
            </div>
        </ConfirmDialog>
    )
}

function Kept() {
    const { dto, actions, editable } = useReconcile()
    const titles = new Map(dto.places.map((place) => [place.id, place.title]))
    if (!dto.kept.length) return null
    return (
        <Fold title="Mantidos por você" count={dto.kept.length}>
            <ul className="space-y-1.5">
                {dto.kept.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-2">
                        <span className="mr-auto min-w-0 break-words">
                            {row.title || row.label} <span className="text-xs text-white/50">{titles.get(row.placeId)}</span>
                        </span>
                        {editable && (
                            <Button size="sm" variant="ghost" disabled={actions.pending} aria-label={`Rever ${row.title || row.label}`} onClick={() => void actions.run({ path: "decide", body: { action: "reopen", items: [{ id: row.id, stamp: row.stamp }] } })}>
                                <RotateCcw aria-hidden /> Rever
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
        </Fold>
    )
}

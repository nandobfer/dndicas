"use client"

import { useRef, useState, type ReactNode } from "react"
import { AlertTriangle, ArrowRight, Check, CircleDashed, ClipboardCheck, ClipboardList, Eye, Loader2, RefreshCw, Sparkles, Square, type LucideIcon } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useMaterialActions, useMaterials } from "../../../hooks/useCampaignMaterials"
import { useCampaignOneShot, useOneShotActions, type OneShotActions } from "../../../hooks/useCampaignOneShot"
import { ONE_SHOT_STAGE_LABELS, ONE_SHOT_STEP_LABELS, type OneShotStage } from "../../../oneshot/constants"
import type { OneShotAction, OneShotDto, OneShotRunDto } from "../../../oneshot/dto"
import { pendingSummary, showsChapter, stageIn } from "../../../oneshot/rules"
import { READY_LEVEL_LABELS } from "../../../ready/constants"
import { resultsText, summaryOf, summaryText } from "../../../ready/rules"
import type { Campaign } from "../../../types"
import { ReadDialog } from "../materials/MaterialDialogs"
import { costText, plural } from "../materials/materials-ui"
import { PreparationLoading } from "../PreparationSkeletons"
import type { PreparationNavigation } from "../preparation-navigation"
import { BudgetDialog } from "./BudgetDialog"
import { ChapterDialog } from "./ChapterDialog"
import { ONE_SHOT_PLACES } from "./one-shot-tabs"
import { StartDialog } from "./StartDialog"
import { StoryDialog } from "./StoryDialog"

const LOOKS: Record<OneShotStage, { Icon: LucideIcon; tone: string }> = {
    todo: { Icon: CircleDashed, tone: "border-white/20 text-white/70" },
    running: { Icon: Loader2, tone: "border-primary/50 text-white" },
    review: { Icon: Eye, tone: "border-sky-400/40 text-sky-200" },
    failed: { Icon: AlertTriangle, tone: "border-red-400/40 text-red-300" },
    adjust: { Icon: RefreshCw, tone: "border-amber-400/40 text-amber-200" },
    done: { Icon: Check, tone: "border-emerald-400/40 text-emerald-300" },
}

const NEXT: Record<OneShotAction, { title: string; text: string; action: string }> = {
    start: { title: "Preparar a one-shot", text: "A IA prepara a história, as sessões, os roteiros e os recursos da mesa. Você aprova antes de entrar no plano.", action: "Preparar one-shot" },
    materials: { title: "Autorizar a leitura", text: "Parte dos materiais só pode ser lida com IA.", action: "Ler com IA" },
    story: { title: "Revisar a história", text: "Confira a proposta. Ao aprovar, a preparação continua sozinha.", action: "Revisar a história" },
    chapters: { title: "Revisar as sessões", text: "Confira as cenas, o elenco e a divisão em sessões.", action: "Revisar as sessões" },
    maps: { title: "Escolher mapas", text: "Alguns lugares precisam que você escolha ou confirme o mapa.", action: "Escolher mapas" },
    budget: { title: "Autorizar gasto", text: "A preparação parou por causa do teto de gasto.", action: "Ver o gasto" },
    continue: { title: "Continuar a preparação", text: "O que ficou pronto continua pronto, e o que já foi pago é reaproveitado.", action: "Continuar" },
    check: { title: "Abrir a Conferência", text: "Veja o que falta em cada sessão antes de jogar.", action: "Abrir a Conferência" },
}

type Dialog = "start" | "story" | "budget" | { read: string[] } | { chapter: string }

/** Da ideia até a mesa (DND-174): um próximo passo, o andamento, o custo e o que falta em cada sessão. */
export function OneShotOverview({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const query = useCampaignOneShot(campaign.id, active)
    if (query.data && campaign.kind === "adventure") return <Library navigation={navigation} dto={query.data} stale={query.isError} />
    if (query.data) return <Overview campaign={campaign} navigation={navigation} dto={query.data} stale={query.isError} refresh={() => void query.refetch()} />
    if (query.isError) return <ErrorState card size="sm" title="Não foi possível carregar a preparação da one-shot." description={apiErrorMessage(query.error, "Verifique a conexão e tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
    return (
        <PreparationLoading label="Carregando a preparação da one-shot">
            <Skeleton className="h-28 rounded-2xl bg-white/[0.07]" />
            <Skeleton className="h-64 rounded-2xl bg-white/[0.07]" />
        </PreparationLoading>
    )
}

const visitor = (go: PreparationNavigation["go"]) => (tab: "check" | "places" | "script", id: string | undefined) => go({ ...(id ? { script: id } : {}), ...ONE_SHOT_PLACES[tab] })
const Stale = () => <p className="text-xs text-amber-200">Sem atualização do servidor. O que está na tela pode ser antigo.</p>

/** A aventura one-shot da biblioteca (DND-182): o que ela tem pronto. Preparar com a IA e jogar são da one-shot que nasce dela. */
function Library({ navigation: { go }, dto, stale }: { navigation: PreparationNavigation; dto: OneShotDto; stale: boolean }) {
    return (
        <div className="space-y-4" data-testid="one-shot-library">
            {stale && <Stale />}
            <section aria-label="O que está pronto" className="flex flex-wrap gap-2">
                <Seal on={dto.scriptReady} label="Roteiro pronto" />
                <Seal on={dto.tableReady} label="Recursos prontos" />
            </section>
            <Sessions library dto={dto} visit={visitor(go)} onCharacters={() => go({ area: "personagens" })} onPlan={() => go({ area: "linha-do-tempo" })} />
        </div>
    )
}

function Overview({ campaign, navigation, dto, stale, refresh }: { campaign: Campaign; navigation: PreparationNavigation; dto: OneShotDto; stale: boolean; refresh: () => void }) {
    const actions = useOneShotActions(campaign.id)
    const [dialog, setDialog] = useState<Dialog | null>(null)
    const editable = dto.canEdit && campaign.status === "active"
    const close = () => setDialog(null)
    const go = navigation.go
    const root = useRef<HTMLDivElement>(null)
    const leaving = useRef(false)
    /** Fecha a janela antes de ir: ela fica por cima de tudo e prenderia o foco na tela nova. */
    const details = (next: Parameters<typeof go>[0]) => {
        leaving.current = true
        close()
        go(next)
    }
    const closed = () => {
        if (!leaving.current) return
        leaving.current = false
        const panel = root.current?.closest("[data-preparation-panel]")?.parentElement?.querySelector<HTMLElement>(":scope > [data-preparation-panel]:not([hidden])")
        if (!panel) return
        panel.tabIndex = -1
        panel.focus()
    }
    /** A sessão em que ir: a primeira que ainda tem algo do tipo pedido. */
    const session = (kind?: "place") => (dto.sessions.find((row) => !row.lived && (kind ? row.pending.some((item) => item.kind === kind) : !row.tableReady)) ?? dto.sessions.find((row) => !row.lived) ?? dto.sessions[0])?.id
    const visit = visitor(go)
    return (
        <div ref={root} className="space-y-4" data-testid="one-shot-overview">
            {stale && <Stale />}
            <Next
                dto={dto}
                editable={editable}
                actions={actions}
                campaignId={campaign.id}
                onOpen={setDialog}
                onMaps={() => visit("places", session("place"))}
                onCheck={() => visit("check", session())}
            />
            {dto.run && <Run run={dto.run} editable={editable} actions={actions} />}
            {dto.run && dto.run.results.length > 0 && <Results results={dto.run.results} />}
            <Stages dto={dto} />
            <Sessions dto={dto} visit={visit} onCharacters={() => go({ area: "personagens" })} />
            {dialog === "start" && <StartDialog campaign={campaign} needsStory={dto.needsStory} actions={actions} onClose={close} />}
            {dialog === "story" && <StoryDialog campaignId={campaign.id} onDetails={() => details({ area: "estruturar" })} onClose={close} onClosed={closed} onDone={refresh} />}
            {dialog === "budget" && dto.run && <BudgetDialog run={dto.run} actions={actions} onClose={close} />}
            {dialog && typeof dialog === "object" && "chapter" in dialog && <ChapterDialog key={dialog.chapter} campaignId={campaign.id} chapterId={dialog.chapter} onDetails={() => details({ area: "linha-do-tempo", prep: dialog.chapter, tab: null, proposal: null })} onClose={close} onClosed={closed} onDone={refresh} />}
            {dialog && typeof dialog === "object" && "read" in dialog && <Reading campaignId={campaign.id} versions={dialog.read} onClose={close} />}
        </div>
    )
}

function Reading({ campaignId, versions, onClose }: { campaignId: string; versions: string[]; onClose: () => void }) {
    return <ReadDialog campaignId={campaignId} versions={versions} actions={useMaterialActions(campaignId)} onClose={onClose} />
}

function Seal({ on, label }: { on: boolean; label: string }) {
    const Icon = on ? Check : CircleDashed
    return (
        <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", on ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-200" : "border-white/20 text-white/60")}>
            <Icon className="size-3.5" aria-hidden /> {label}
            <span className="sr-only">{on ? ": sim" : ": ainda não"}</span>
        </span>
    )
}

function Next({ dto, editable, actions, campaignId, onOpen, onMaps, onCheck }: { dto: OneShotDto; editable: boolean; actions: OneShotActions; campaignId: string; onOpen: (dialog: Dialog) => void; onMaps: () => void; onCheck: () => void }) {
    const { next, run, stages } = dto
    const reading = next === "materials"
    const library = useMaterials(campaignId, reading)
    const waiting = new Set(stageIn(stages, "materials").parts.filter((part) => part.stage === "review").map((part) => part.id))
    const versions = (library.data?.items ?? []).filter((item) => waiting.has(item.id)).map((item) => item.current.id)
    const chapter = stageIn(stages, "chapters").parts.find((part) => part.stage === "review")
    // Quem só consulta ainda pode abrir a Conferência.
    const shown = next === "check" || editable ? next : null
    const running = stages.find((row) => row.stage === "running")
    const step = shown ? NEXT[shown] : dto.tableReady ? { title: "Pronta para jogar", text: "Nada falta nas sessões.", action: "" } : { title: running ? `Preparando: ${ONE_SHOT_STEP_LABELS[running.step]}` : run?.state === "running" ? "Preparando a one-shot" : "Preparação da one-shot", text: running?.detail ?? "Você pode sair desta tela e voltar depois.", action: "" }
    const left = summaryText(pendingSummary(dto.sessions))
    const needsAi = shown === "start" && !dto.ai.available
    const act: Record<OneShotAction, () => void> = {
        start: () => onOpen("start"),
        materials: () => onOpen({ read: versions }),
        story: () => onOpen("story"),
        chapters: () => chapter && onOpen({ chapter: chapter.id }),
        maps: onMaps,
        budget: () => onOpen("budget"),
        continue: () => run && void actions.resume(run.id),
        check: onCheck,
    }
    return (
        <section aria-label="Próximo passo" data-testid="one-shot-next" data-next={shown ?? ""} className="space-y-3 rounded-2xl border border-primary/40 bg-primary/10 p-4">
            <div className="flex flex-wrap items-center gap-4">
                <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                    <p className="text-xs font-semibold text-white/60">Próximo passo</p>
                    <h3 className="flex items-center gap-2 text-lg font-semibold text-white">
                        {!shown && run?.state === "running" && <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
                        {step.title}
                    </h3>
                    <p className="text-sm text-white/70">{shown === "continue" && run?.failure ? run.failure : shown === "check" && left ? `Ainda falta: ${left}.` : step.text}</p>
                </div>
                {shown && (
                    <div className="flex flex-wrap gap-2">
                        {reading && run && (
                            <Button variant="ghost" disabled={actions.busy} onClick={() => void actions.resume(run.id)}>
                                Seguir sem esta leitura
                            </Button>
                        )}
                        <Button disabled={actions.busy || needsAi || (reading && !versions.length)} onClick={act[shown]}>
                            {shown === "start" && <Sparkles aria-hidden />} {step.action} {shown !== "start" && <ArrowRight aria-hidden />}
                        </Button>
                    </div>
                )}
            </div>
            {needsAi && <p className="text-sm text-amber-100">{dto.ai.reason}</p>}
            <div className="flex flex-wrap gap-2">
                <Seal on={dto.scriptReady} label="Roteiro pronto" />
                <Seal on={dto.tableReady} label="Mesa pronta" />
            </div>
        </section>
    )
}

function Run({ run, editable, actions }: { run: OneShotRunDto; editable: boolean; actions: OneShotActions }) {
    const live = run.state === "running" || run.state === "waiting"
    const { estimated, spent } = run
    const planned = estimated.usd || !estimated.partial ? `${costText(estimated.usd)}${estimated.partial ? ", mais o que está sem estimativa" : ""}` : "sem estimativa"
    const paid = `${costText(spent.usd)}${spent.unknown ? `, mais ${plural(spent.unknown, ["resposta sem preço informado", "respostas sem preço informado"])}` : ""}`
    const rows = [
        ["Nível", READY_LEVEL_LABELS[run.level]],
        ["Previsto", planned],
        ["Gasto", paid],
        ["Teto", run.limitUsd === null ? "Sem teto" : costText(run.limitUsd)],
    ]
    return (
        <section aria-label="Custo da preparação" className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <dl className="mr-auto flex min-w-0 flex-wrap gap-x-5 gap-y-1">
                {rows.map(([label, value]) => (
                    <div key={label} className="flex gap-1.5">
                        <dt className="text-white/50">{label}:</dt>
                        <dd className="text-white/85">{value}</dd>
                    </div>
                ))}
            </dl>
            {live && editable && (
                <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.cancel(run.id)}>
                    <Square aria-hidden /> Parar
                </Button>
            )}
        </section>
    )
}

/** O que a execução deixou. O que ainda falta para jogar fica nas sessões, em outra conta. */
function Results({ results }: { results: OneShotRunDto["results"] }) {
    const empty = results.find((row) => row.kind === "place" && row.result === "none")?.count ?? 0
    return (
        <section aria-label="Resultado da preparação" className="space-y-1 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <p className="text-white/85">
                <span className="text-white/50">Nos recursos, a preparação deixou:</span> {resultsText(results.flatMap(({ result, count }) => Array.from({ length: count }, () => result)))}
            </p>
            {empty > 0 && <p className="text-xs text-amber-200">{empty === 1 ? "1 busca de imagem terminou" : `${empty} buscas de imagem terminaram`} sem encontrar nada que sirva. Escolha as imagens na Conferência ou prepare no nível Completo.</p>}
        </section>
    )
}

function StageChip({ stage }: { stage: OneShotStage }) {
    const { Icon, tone } = LOOKS[stage]
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs", tone)}>
            <Icon className={cn("size-3", stage === "running" && "animate-spin motion-reduce:animate-none")} aria-hidden /> {ONE_SHOT_STAGE_LABELS[stage]}
        </span>
    )
}

function Stages({ dto }: { dto: OneShotDto }) {
    const chapters = showsChapter(dto.chapters)
    return (
        <Box title="Etapas">
            <ol className="space-y-2" aria-label="Etapas">
                {dto.stages.map((row) => {
                    // Com um capítulo só, o nome dele não acrescenta nada.
                    const parts = row.step === "chapters" && !chapters ? [] : row.parts
                    return (
                        <li key={row.step} data-step={row.step} data-stage={row.stage} className="space-y-1 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm">
                            <p className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-white">{ONE_SHOT_STEP_LABELS[row.step]}</span>
                                <StageChip stage={row.stage} />
                                <span className="min-w-0 break-words text-xs text-white/65">{row.detail}</span>
                            </p>
                            {parts.length > 0 && (
                                <details open={row.stage === "failed" || undefined}>
                                    <summary className="cursor-pointer rounded text-xs text-white/60 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">Detalhes</summary>
                                    <ul className="space-y-1 pt-1.5">
                                        {parts.map((part) => (
                                            <li key={part.id} className="flex flex-wrap items-center gap-2 text-xs">
                                                <span className="min-w-0 break-words text-white/85">{part.title}</span>
                                                <StageChip stage={part.stage} />
                                                <span className="text-white/60">{part.detail}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                        </li>
                    )
                })}
            </ol>
        </Box>
    )
}

function Sessions({ dto, visit, onCharacters, library = false, onPlan }: { dto: OneShotDto; visit: (tab: "check" | "script", id: string) => void; onCharacters: () => void; library?: boolean; onPlan?: () => void }) {
    const chapters = showsChapter(dto.chapters)
    return (
        <Box
            title="Sessões"
            action={
                <Button size="sm" variant="ghost" onClick={onCharacters}>
                    {library ? "Personagens preparados" : "Personagens dos jogadores"} <ArrowRight aria-hidden />
                </Button>
            }
        >
            {dto.sessions.length ? (
                <ul className="space-y-2" aria-label="Sessões">
                    {dto.sessions.map((row) => (
                        <li key={row.id} data-testid="one-shot-session" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-sm">
                            <div className="min-w-0 flex-1 basis-56 space-y-1">
                                <p className="break-words font-medium text-white">{row.title}</p>
                                {chapters && <p className="text-xs text-white/50">{row.chapter}</p>}
                                <p className="break-words text-xs text-white/65">{row.lived ? "Já jogada ou em andamento." : row.pending.length ? `${summaryText(summaryOf(row.pending))}.` : library ? "Tudo pronto." : "Tudo pronto para jogar."}</p>
                            </div>
                            <Button size="sm" variant="outline" aria-label={`Abrir o roteiro de ${row.title}`} onClick={() => visit("script", row.id)}>
                                <ClipboardList aria-hidden /> Roteiro
                            </Button>
                            <Button size="sm" variant="outline" aria-label={`Abrir a Conferência de ${row.title}`} onClick={() => visit("check", row.id)}>
                                <ClipboardCheck aria-hidden /> Conferência
                            </Button>
                        </li>
                    ))}
                </ul>
            ) : library ? (
                <div className="flex flex-wrap items-center gap-3">
                    <p className="mr-auto text-sm text-white/60">Esta aventura ainda não tem sessões no plano.</p>
                    <Button size="sm" variant="outline" onClick={onPlan}>
                        Ir para a linha do tempo <ArrowRight aria-hidden />
                    </Button>
                </div>
            ) : (
                <p className="text-sm text-white/60">As sessões aparecem aqui depois que você aprovar a história e a divisão dela.</p>
            )}
        </Box>
    )
}

function Box({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="mr-auto text-sm font-semibold text-white">{title}</h3>
                {action}
            </div>
            {children}
        </section>
    )
}

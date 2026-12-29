import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, MotionConfig, motion } from "framer-motion"
import { CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { fadeUp, tabSwap } from "@/components/motion/presets"
import type { Campaign } from "../../types"
import { DEFAULT_ENVIRONMENT } from "../../battlemaps/environment"
import { BLANK_SETUP, type Brief, type Draft, type Setup } from "../../battlemaps/schema"
import { battlemapFlow, runningHint, runningLabel, STEP_LABELS, type Action, type StepId } from "../../battlemaps/flow"
import { useCampaignBattlemaps } from "../../hooks/useCampaignBattlemaps"
import { usePlaceDescription, type PlaceDescriptionState } from "../../hooks/usePlaceDescription"
import { PreparationCloseGuard, PreparationWindow } from "../table/PreparationWindow"
import { BattlemapReview, type CandidateState } from "./BattlemapReview"
import { BattlemapHeader } from "./BattlemapHeader"
import { BattlemapRequest } from "./BattlemapRequest"
import { BattlemapActions, BattlemapNotices } from "./BattlemapActions"
import { BattlemapApply } from "./BattlemapApply"
import { useUpdateHold } from "@/features/desktop/update-activity"
import { DraftSkeleton } from "./BattlemapSkeletons"
import { confirmations, type Confirmation } from "./battlemap-confirmations"
import { BriefEditor } from "./BattlemapBrief"
import { useBattlemapConfirm, type Ask } from "./BattlemapConfirm"

/**
 * Saída com ajustes locais pede confirmação pelo diálogo do sistema, nunca por caixa nativa. A descrição da cena é salva antes de
 * fechar; se não der, a janela avisa.
 */
function LeaveGuard({ dirty, place, ask }: { dirty: boolean; place?: PlaceDescriptionState; ask: Ask }) {
    const guard = useContext(PreparationCloseGuard)
    const unsaved = place?.pending ? place : undefined
    useEffect(() => {
        if (!guard) return
        const leave = (confirmation: Confirmation, close: () => void, discard?: () => void) =>
            ask(confirmation, (o) => {
                discard?.()
                o.onSuccess()
                close()
            })
        guard.current = dirty
            ? (close) => leave(confirmations.leave(), close)
            : unsaved
              ? (close) => void unsaved.flush().then((failed) => (failed ? leave(confirmations.leaveUnsaved(failed), close, unsaved.useSaved) : close()))
              : null
        return () => {
            guard.current = null
        }
    }, [guard, dirty, unsaved, ask])
    return null
}

interface Props {
    campaign: Campaign
    source?: { mapId: string; versionId: string; sceneId?: string }
    /** Cena do roteiro que pediu o mapa: nome e descrição do lugar vêm dela (DND-154). */
    sceneId?: string
    /** Nome e descrição que já abrem preenchidos num pedido novo: um lugar do atlas (DND-155). */
    request?: Pick<Setup, "name" | "description">
    /** Rascunho que já abre: o da conferência da sessão (DND-138). */
    draft?: string
    /** O mapa foi salvo na biblioteca enquanto a janela estava aberta. */
    onSaved?: (map: { mapId: string; versionId: string; name: string }) => void
    close: () => void
}
export default function BattlemapWindow(props: Props) {
    return props.sceneId && !props.source ? <SceneBattlemap {...props} sceneId={props.sceneId} /> : <BattlemapWorkspace {...props} />
}
function SceneBattlemap(props: Props & { sceneId: string }) {
    return <BattlemapWorkspace {...props} place={usePlaceDescription(props.campaign.id, props.sceneId)} />
}

function BattlemapWorkspace({ campaign, source, request, draft: opened, place, onSaved, close }: Props & { place?: PlaceDescriptionState }) {
    const w = useCampaignBattlemaps(campaign, opened),
        { ask, dialog } = useBattlemapConfirm(),
        [settings, update] = useState<Setup>({ ...BLANK_SETUP, ...request }),
        // Pedido do rascunho em edição: sobrevive à consulta de outras etapas até ser guardado ou desfeito.
        [brief, rewrite] = useState<Brief>(),
        [view, setView] = useState<{ step: StepId; at: StepId }>(),
        [last, shown] = useState<string>(),
        [candidateState, see] = useState<CandidateState>("loading"),
        [dirty, mark] = useState(false),
        [base, pin] = useState<Draft>(),
        [remote, compareRemote] = useState(false)
    // Paredes e sugestões mudam no mapa, sem campo de texto: só `dirty` sabe disso.
    useUpdateHold("map", dirty || !!brief || !!place?.pending)
    const d = base ?? w.draft,
        c = d?.current,
        flow = d && battlemapFlow(d, w.capacity, dirty || !!brief),
        // A consulta de uma etapa vale só enquanto o fluxo não avança: ao mudar a etapa atual, a janela abre a nova.
        step = (view && view.at === flow?.current ? view.step : flow?.current) || "request",
        consulting = !!flow && step !== flow.current
    const inspect = (s: StepId) => flow && setView({ step: s, at: flow.current })
    // Revisão em que o conteúdo mudou: reservas e mudanças só de job não recarregam nem remontam a prévia.
    const signature = c ? JSON.stringify(c) : ""
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const contentRevision = useMemo(() => d?.revision ?? 0, [d?.id, signature])
    // A versão aceita tem revisão própria: aprovar a planta muda `accepted` sem mudar a candidata.
    const acceptedSignature = d?.accepted ? JSON.stringify(d.accepted) : ""
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const acceptedRevision = useMemo(() => d?.revision ?? 0, [d?.id, acceptedSignature])
    // Só o que foi salvo com a janela aberta: retomar um rascunho antigo não avisa ninguém.
    const before = useRef<{ id: string; saved?: number }>(undefined)
    const { id: draftId, saved: savedAs, mapId, versionId } = w.draft ?? {}
    const savedName = w.draft?.settings.name ?? ""
    useEffect(() => {
        if (!draftId) return
        const last = before.current
        before.current = { id: draftId, saved: savedAs }
        if (last?.id === draftId && savedAs !== undefined && savedAs !== last.saved && mapId && versionId) onSaved?.({ mapId, versionId, name: savedName })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draftId, savedAs])
    if (w.forbidden)
        return (
            <PreparationWindow title="Acesso encerrado" close={close}>
                Acesso à preparação indisponível.
            </PreparationWindow>
        )
    const saved = base && w.draft && base.revision !== w.draft.revision && w.draft.id === base.id
    const act = (a: Action) => {
        if (!d || !c) return
        const run = (cmd: string) => (o: Parameters<Parameters<Ask>[1]>[0]) => w.run(cmd, undefined, o)
        if (a.id === "resume") setView(undefined)
        else if (a.id === "plan") ask(confirmations.plan(!!c.plan, !!c.asset, d.settings.environment), (o) => w.run("plan", { repair: o.accepted }, o))
        else if (a.id === "image") ask(confirmations.image(!!c.asset), run("image"))
        else if (a.id === "detect") ask(confirmations.detect(), run("detect"))
        else if (a.id === "review") ask(confirmations.review(), run("review"))
        else if (a.id === "approve-plan") ask(confirmations.approvePlan(), run("approve"))
        else if (a.id === "approve") ask(confirmations.approve(!!c.stale, c.checked), run("approve"))
        else if (a.id === "save") ask(confirmations.save(), run("save"))
        else if (a.id === "discard") ask(confirmations.discard(), run("discard"))
        else if (a.id === "restore") ask(confirmations.restore(), run("discard"))
        else if (a.id === "apply") {
            inspect("finish")
            document.getElementById("battlemap-apply")?.scrollIntoView({ block: "nearest", behavior: "smooth" })
        }
    }
    const configurable = !!w.capacity?.configurable
    const failed = d?.failure?.stage,
        stage = failed === "image" ? "image" : failed === "plan" ? "plan" : "vision"
    const topError = w.error && w.error !== d?.error ? w.error : ""
    return (
        <PreparationWindow wide title="Battlemaps · Preparação privada" close={close}>
            <MotionConfig reducedMotion="user">
                <LeaveGuard dirty={dirty || !!brief} place={place} ask={ask} />
                {dialog}
                <div className="flex h-full flex-col gap-3 overflow-auto p-3 text-sm">
                    <AnimatePresence initial={false}>
                        {topError && (
                            <motion.p key="error" role="alert" variants={fadeUp} initial="hidden" animate="visible" exit="exit" className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
                                {topError}
                            </motion.p>
                        )}
                    </AnimatePresence>
                    {saved && (
                        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5">
                            <span className="mr-auto">A revisão {w.draft?.revision} chegou do servidor enquanto você ajustava esta cópia.</span>
                            <Button variant="ghost" onClick={() => compareRemote(!remote)}>
                                {remote ? "Voltar aos ajustes locais" : "Comparar revisão do servidor"}
                            </Button>
                            <Button
                                variant="outline"
                                onClick={() =>
                                    ask(confirmations.server(w.draft?.revision ?? 0), (o) => {
                                        compareRemote(false)
                                        pin(undefined)
                                        mark(false)
                                        o.onSuccess()
                                    })
                                }
                            >
                                Carregar revisão {w.draft?.revision} do servidor
                            </Button>
                        </div>
                    )}
                    {!d && w.id ? (
                        <DraftSkeleton />
                    ) : !d || !c || !flow ? (
                        <BattlemapRequest w={w} source={source} settings={place ? place.request : settings} update={place ? (next) => place.update({ ...next, environment: next.environment ?? DEFAULT_ENVIRONMENT }) : update} ask={ask} place={place} />
                    ) : (
                        <>
                            <BattlemapHeader d={d} flow={flow} view={step} inspect={inspect} />
                            <BattlemapNotices flow={flow} configurable={configurable} stage={stage} />
                            <AnimatePresence mode="wait" initial={false}>
                                <motion.div key={step} variants={tabSwap} initial="hidden" animate="visible" exit="exit" className="space-y-3">
                                    {step === "request" && (
                                        <BriefEditor
                                            settings={d.settings}
                                            draft={brief}
                                            change={rewrite}
                                            busy={w.busy || dirty}
                                            save={(value) => w.run("describe", value, { onSuccess: () => rewrite(undefined) })}
                                        />
                                    )}
                                    {flow.running && (
                                        <section role="status" className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-4">
                                            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden />
                                            <div>
                                                <p className="font-medium">{runningLabel(flow.running, d)}</p>
                                                <p className="text-xs text-muted-foreground">{runningHint(flow.running, d)} O rascunho fica preservado.</p>
                                            </div>
                                        </section>
                                    )}
                                    {step === "finish" && flow.approval && (
                                        <p className="flex items-center gap-2 text-emerald-300">
                                            <CheckCircle2 className="h-4 w-4" aria-hidden />
                                            {flow.approval === "ai" ? "Aprovado com conferência por IA" : "Aprovado manualmente"}
                                            {d.saved ? " · salvo na biblioteca de mapas" : " · salve o mapa para aplicá-lo a uma cena"}
                                        </p>
                                    )}
                                    {step === "finish" && d.saved && !dirty && <BattlemapApply w={w} d={d} ask={ask} />}
                                </motion.div>
                            </AnimatePresence>
                            {saved && remote && w.draft && (
                                <div className="flex min-h-96 flex-1 flex-col">
                                    <BattlemapReview
                                        key={"server" + w.draft.revision}
                                        d={w.draft}
                                        w={{ ...w, busy: true }}
                                        campaignId={campaign.id}
                                        reference={false}
                                        ask={ask}
                                        dirty={() => {}}
                                    />
                                </div>
                            )}
                            {c.plan || c.asset ? (
                                <motion.div
                                    key={c.asset ?? "plan"}
                                    initial={{ opacity: 0, scale: 0.99 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    transition={{ duration: 0.3 }}
                                    className={saved && remote ? "hidden" : "flex min-h-96 flex-1 flex-col gap-2"}
                                >
                                    <BattlemapReview
                                        key={contentRevision}
                                        campaignId={campaign.id}
                                        d={d}
                                        w={w}
                                        ask={ask}
                                        imageRevision={contentRevision}
                                        acceptedRevision={acceptedRevision}
                                        candidate={see}
                                        placeholder={last}
                                        shown={shown}
                                        reference={step === "plan" || step === "request"}
                                        dirty={(v) => {
                                            mark(v)
                                            pin(v ? d : undefined)
                                        }}
                                    />
                                </motion.div>
                            ) : flow.running ? (
                                <Skeleton className="min-h-96 flex-1 rounded-xl" data-testid="battlemap-preview-skeleton" />
                            ) : (
                                <p className="text-muted-foreground">Solicite a planta para revisar as paredes e gerar a arte.</p>
                            )}
                            <BattlemapActions
                                flow={
                                    consulting
                                        ? // Consultando outra etapa, só é possível voltar: nada avança com a prévia errada na tela.
                                          { ...flow, primary: { id: "resume", label: `Voltar para ${STEP_LABELS[flow.current]}` }, secondary: [], destructive: [] }
                                        : // Aprovar só depois de a candidata atual aparecer na prévia (DND-115).
                                          (flow.primary?.id === "approve" || flow.primary?.id === "approve-plan") &&
                                            !flow.primary.disabled &&
                                            candidateState !== "visible"
                                          ? {
                                                ...flow,
                                                primary: {
                                                    ...flow.primary,
                                                    disabled:
                                                        // Imagem já carregada com a camada oculta: esperar não libera, é preciso reexibir.
                                                        candidateState === "hidden"
                                                            ? "Ative Arte em Camadas ou selecione Só imagem para aprovar."
                                                            : flow.primary.id === "approve"
                                                              ? "Aguarde a arte atual aparecer na prévia para aprovar."
                                                              : "Aguarde a planta aparecer na prévia para aprovar.",
                                                },
                                            }
                                          : flow
                                }
                                busy={w.busy} loading={w.loading.capacity} configurable={configurable} act={act} />
                        </>
                    )}
                </div>
            </MotionConfig>
        </PreparationWindow>
    )
}

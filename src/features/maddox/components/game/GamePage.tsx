"use client"

import { maddoxRoutes } from "@/features/maddox/routes"
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { motion } from "framer-motion"
import { ArrowLeft, Dices, History, Hourglass, MessageCircle, Swords } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useAuth } from "@/core/hooks/useAuth"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { MADDOX_RESET_NOTICE_PARAM, MADDOX_RESET_NOTICE_VALUE, MADDOX_RESET_TEXTS, MADDOX_TURN_PHASE_LABELS } from "../../constants"
import type { MaddoxGameMessageDto, MaddoxGameStateDto } from "../../game-types"
import type { MaddoxGameActionInput } from "../../game-schemas"
import { actionOptionsView, combatBannerText, combatRecoveringBannerText, combatTurnRecovering, newestRewindNoticeId, composerBlockReason, masterBannerText, opexActingView, opexBannerText, talkBlockReason, turnProgress, visibleLiveGenerations } from "../../game-view"
import { useMaddoxOpexTableActions } from "../../hooks/useMaddoxOpex"
import { OpexFailureBanner } from "./OpexFailureBanner"
import type { MaddoxCombatActionInput } from "../../combat-schemas"
import { useCancelCombatAction, useChooseSneakAttack, useDecideReaction, useEndCombatTurn, useRequestCombatAdjustment, useAnswerCombatPrep, useInvalidateCombatPrepCache, useRestartCombatPrep, useRetryCombatPrep, useRollCombatStep, useSkipCombatPrep, useSubmitCombatAction } from "../../hooks/useMaddoxCombat"
import { CombatActionBar, CombatWaitBar } from "./combat/CombatActionBar"
import { CombatPrepBlockedNotice, CombatPrepStalledNotice } from "./combat/CombatCards"
import { useNow, useServerClockOffset } from "./combat/CombatantStatus"
import { stalledCombatPreps } from "../../combat-prep-stall"
import {
    fetchOlderGameMessages,
    useMaddoxGame,
    useSendMasterTalk,
    useMaddoxGamePresence,
    useMaddoxGameRealtime,
    useRollMaddoxCheck,
    useConfirmReviewRetry,
    useSendMaddoxGameAction,
    useSkipMaddoxPlayer,
    type MaddoxGamePresence,
} from "../../hooks/useMaddoxGame"
import { RarityChip, RigorChip, rigorColor } from "../campaigns/campaign-visuals"
import { useMaddoxGameStream, type MaddoxGameStreamState } from "../../hooks/useMaddoxGameStream"
import { GameComposer } from "./GameComposer"
import { COMBAT_COLOR } from "./GameCombatCard"
import { GameMessageList } from "./GameMessageList"
import { useGameLevelUps } from "./GameLevelUps"
import { MySheetButton } from "./MySheetButton"
import { NpcPanel } from "./NpcPanel"
import { MasterTalkButton } from "./MasterTalkButton"
import { SceneImageButton } from "./SceneImageButton"
import { useRequestMaddoxNpcPortrait, useRequestMaddoxSceneImage } from "../../hooks/useMaddoxSceneImages"
import { TurnPanel } from "./TurnPanel"
import { TurnsMenu } from "./TurnsMenu"
import { rewindBannerText } from "../../rewind-plan"
import { restBannerText } from "../../rest-view"
import { useMaddoxRest } from "../../hooks/useMaddoxRest"
import { campaignDesktopHeight } from "@/features/campaign-shared/layout"
import { CampaignChatHeader } from "../CampaignChatHeader"
import { MasterRevertNotice, MasterSeatBadge } from "./MasterSeatBadge"
import { JournalSearchDialog } from "../journal/JournalSearchDialog"
import { JournalWindowButton } from "../journal/JournalWindow"

const errorStatus = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status

/** `/campanhas-maddox/[id]/mesa`: o jogo por turnos (turno do mestre e turno dos jogadores), em tempo real. */
export function GamePage({ campaignId }: { campaignId: string }) {
    const { userId } = useAuth()
    const game = useMaddoxGame(campaignId)
    useMaddoxGameRealtime(userId)
    const presence = useMaddoxGamePresence(campaignId, game.data?.status === "active")
    const stream = useMaddoxGameStream(campaignId, game.data?.status === "active")

    if (game.isLoading) {
        return (
            <div className="space-y-6" aria-busy="true" aria-label="Carregando mesa">
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-96 w-full rounded-xl" />
            </div>
        )
    }
    if (game.isError || !game.data) {
        return (
            <div className="space-y-6">
                <BackLink campaignId={campaignId} />
                {errorStatus(game.error) === 404 ? (
                    <EmptyState icon={Swords} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." />
                ) : (
                    <ErrorState title="Não foi possível carregar a mesa" onRetry={() => void game.refetch()} />
                )}
            </div>
        )
    }
    const state = game.data
    // Reinício da campanha (DND-50): a mesa aberta volta à tela da campanha com o aviso.
    if (state.status !== "active" && state.resetAt) return <ResetRedirect campaignId={campaignId} />
    if (state.status !== "active") {
        return (
            <div className="space-y-6">
                <BackLink campaignId={campaignId} />
                <EmptyState icon={Hourglass} title="A campanha ainda não começou" description="O dono inicia a campanha no lobby depois que o cenário e os personagens estiverem prontos." />
            </div>
        )
    }
    return <GameTable state={state} presence={presence} stream={stream} />
}

function ResetRedirect({ campaignId }: { campaignId: string }) {
    const router = useRouter()
    useEffect(() => {
        router.replace(`${maddoxRoutes.detail(campaignId)}?${MADDOX_RESET_NOTICE_PARAM}=${MADDOX_RESET_NOTICE_VALUE}`)
    }, [campaignId, router])
    return (
        <div className="space-y-6" aria-busy="true" data-testid="reset-redirect">
            <BackLink campaignId={campaignId} />
            <EmptyState icon={Hourglass} title={MADDOX_RESET_TEXTS.notice} description="Voltando à tela da campanha…" />
        </div>
    )
}

function BackLink({ campaignId }: { campaignId: string }) {
    return (
        <Link href={maddoxRoutes.detail(campaignId)} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à campanha
        </Link>
    )
}

function GameTable({ state, presence, stream }: { state: MaddoxGameStateDto; presence: MaddoxGamePresence; stream: MaddoxGameStreamState }) {
    const color = rigorColor(state.rigor)
    const send = useSendMaddoxGameAction(state.campaignId)
    const combatAct = useSubmitCombatAction(state.campaignId)
    const combatCancel = useCancelCombatAction(state.campaignId)
    const combatSneak = useChooseSneakAttack(state.campaignId)
    const combatEnd = useEndCombatTurn(state.campaignId)
    const combatRoll = useRollCombatStep(state.campaignId)
    const prepRetry = useRetryCombatPrep(state.campaignId)
    const prepAnswer = useAnswerCombatPrep(state.campaignId)
    const prepSkip = useSkipCombatPrep(state.campaignId)
    const prepRestart = useRestartCombatPrep(state.campaignId)
    const prepReprepare = useInvalidateCombatPrepCache(state.campaignId)
    const combatAdjust = useRequestCombatAdjustment(state.campaignId)
    const combatReact = useDecideReaction(state.campaignId)
    // DND-74: o "Conversar com o Mestre" (canto do chat) também abre pelo "Perguntar ao mestre" da barra do combate.
    const [talkOpen, setTalkOpen] = useState(false)
    const levelUps = useGameLevelUps(state.campaignId, state.me.levelUps)
    const [combatInvalid, setCombatInvalid] = useState<string | null>(null)
    const tactical = state.combat?.tactical ?? null
    // DND-75: o aviso de preparação parada sai do relógio da tela (a mesa não é relida quando o limite passa).
    const prepClockOffset = useServerClockOffset(tactical?.preparation?.serverTime)
    const prepClock = useNow(15_000, Boolean(tactical?.order.some((slot) => slot.prep?.status === "preparing"))) + prepClockOffset
    const stalledPreps = tactical ? stalledCombatPreps(tactical.order, prepClock) : []
    const skip = useSkipMaddoxPlayer(state.campaignId)
    const opexActions = useMaddoxOpexTableActions(state.campaignId)
    const rollCheck = useRollMaddoxCheck(state.campaignId)
    const retryReview = useConfirmReviewRetry(state.campaignId)
    const sceneImage = useRequestMaddoxSceneImage(state.campaignId)
    const talk = useSendMasterTalk(state.campaignId)
    const portrait = useRequestMaddoxNpcPortrait(state.campaignId)
    const rest = useMaddoxRest(state.campaignId)
    const replays = useMemo(() => new Map(stream.rolled.map((item) => [item.messageId, item.roll])), [stream.rolled])
    const [older, setOlder] = useState<MaddoxGameMessageDto[]>([])
    const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null)
    const [loadingMore, setLoadingMore] = useState(false)
    const [invalidReason, setInvalidReason] = useState<string | null>(null)
    // Volta a um turno (DND-44): as páginas anteriores carregadas podem ter mensagens que saíram da mesa; recomeça.
    // Só um aviso NOVO reinicia: o aviso que sai da janela das mensagens recentes não apaga o que o jogador carregou.
    const [olderKey, setOlderKey] = useState(() => newestRewindNoticeId(state.messages, ""))
    const rewindKey = newestRewindNoticeId(state.messages, olderKey)
    if (olderKey !== rewindKey) {
        setOlderKey(rewindKey)
        setOlder([])
        setOlderHasMore(null)
    }

    // Mensagens novas chegam pelo estado; as anteriores carregadas ficam guardadas (sem duplicar).
    const recentIds = new Set(state.messages.map((message) => message.id))
    const messages = [...older.filter((message) => !recentIds.has(message.id)), ...state.messages]
    const hasMore = olderHasMore ?? state.hasMore
    const live = visibleLiveGenerations(stream, messages)
    // Cada fala do Maddox que termina (ao vivo ou gravada) devolve o foco ao campo de texto.
    const lastMaddoxId = [...state.messages].reverse().find((message) => message.kind === "narration" || message.kind === "answer" || message.kind === "check")?.id ?? ""
    const focusKey = `${stream.finished}:${lastMaddoxId}`

    const loadMore = async () => {
        const first = messages[0]
        if (!first) return
        setLoadingMore(true)
        try {
            const page = await fetchOlderGameMessages(state.campaignId, first.id)
            setOlder((current) => [...page.messages, ...current])
            setOlderHasMore(page.hasMore)
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível carregar as mensagens anteriores"))
        } finally {
            setLoadingMore(false)
        }
    }

    const onSend = async (input: MaddoxGameActionInput) => {
        setInvalidReason(null)
        try {
            await send.mutateAsync(input)
            return true
        } catch (error) {
            if (apiErrorCode(error) === "ACTION_INVALID") setInvalidReason(apiErrorMessage(error, "Essa ação não é possível para o seu personagem."))
            return false
        }
    }

    const onCombatAct = async (input: MaddoxCombatActionInput) => {
        setCombatInvalid(null)
        try {
            await combatAct.mutateAsync(input)
            return true
        } catch (error) {
            // O motivo da recusa (ação livre ou ataque furtivo, DND-41) aparece no próprio menu.
            const code = apiErrorCode(error)
            if (code === "ACTION_INVALID" || code?.startsWith("SNEAK_ATTACK_")) setCombatInvalid(apiErrorMessage(error, "Essa ação não é possível para o seu personagem."))
            else toast.error(apiErrorMessage(error, "Não foi possível agir"))
            return false
        }
    }
    const myCombatTurn = Boolean(tactical && state.me.combat?.myTurn && state.turn.phase === "players")
    // DND-62: combate em andamento sem vez aberta — aviso de retomada (o servidor reabre a vez na leitura da mesa).
    const recoveringCombatTurn = combatTurnRecovering(state)
    const combatBusy = combatAct.isPending || combatEnd.isPending || combatCancel.isPending
    // DND-74: a conversa com o mestre vale em qualquer fase (inclusive com testes pendentes e no combate tático).
    const talkBlock = talkBlockReason(state)

    // Sugestões de ação (DND-30): o clique declara o texto, como o envio pelo campo.
    const optionsView = actionOptionsView(state, messages)

    const progress = turnProgress(state, presence)
    const masterTurn = state.turn.phase === "master"

    return (
        // No celular a coluna lateral vem abaixo do chat, com rolagem da página.
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`flex flex-col gap-3 lg:min-h-[640px] ${campaignDesktopHeight}`} data-testid="game-page" data-layout="fill">
            <CampaignChatHeader
                campaignId={state.campaignId}
                color={color}
                icon={Swords}
                title={state.name}
                chips={
                    <>
                        <RigorChip rigor={state.rigor} />
                        <RarityChip color={color}>Turno {state.turn.number}</RarityChip>
                        <MasterSeatBadge master={state.master} color={color} />
                        {state.me.isOwner && state.me.rewind && <TurnsMenu campaignId={state.campaignId} control={state.me.rewind} turn={state.turn} />}
                        {state.combat && (
                            <RarityChip color={COMBAT_COLOR}>
                                <Swords className="h-3 w-3" aria-hidden />
                                <span data-testid="combat-chip">Em combate · {state.combat.title}</span>
                            </RarityChip>
                        )}
                    </>
                }
                actions={
                    <>
                        <SceneImageButton control={state.sceneImages} busy={sceneImage.isPending} onRequest={() => sceneImage.mutate()} />

                        <JournalSearchDialog campaignId={state.campaignId} color={color} />
                        <JournalWindowButton campaignId={state.campaignId} />
                        <MySheetButton sheet={state.me.sheet} />
                    </>
                }
                banner={
                    <>
                    <p className="flex items-center gap-2 text-xs text-white/80" role="status" data-testid="turn-banner">
                        {masterTurn ? <Dices className="h-3.5 w-3.5 shrink-0" style={{ color }} aria-hidden /> : <MessageCircle className="h-3.5 w-3.5 shrink-0" style={{ color }} aria-hidden />}
                        {masterTurn
                            ? masterBannerText(state)
                            : restBannerText(state.turn.restWaiting)
                              ? restBannerText(state.turn.restWaiting)
                              : opexBannerText(state)
                              ? opexBannerText(state)
                              : state.turn.combatActor
                              ? combatBannerText(state)
                              : recoveringCombatTurn
                              ? combatRecoveringBannerText(state)
                              : `${MADDOX_TURN_PHASE_LABELS.players} — ${progress.declared} de ${progress.total} ${presence.available ? "jogador(es) online" : "jogador(es)"} já declararam`}
                    </p>
                    {state.turn.rewind && (
                        <p className="flex items-center gap-2 text-xs text-amber-200/90" role="status" data-testid="rewind-banner">
                            <History className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            {rewindBannerText(state.turn.rewind)}
                        </p>
                    )}
                    <MasterRevertNotice master={state.master} />
                    {state.me.isOwner && state.turn.reviewRetry && (
                        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                            A revisão de um registro ficou sem resposta. Reenviar pode gerar outra cobrança.
                            <Button size="sm" disabled={retryReview.isPending} onClick={() => retryReview.mutate(state.turn.reviewRetry!)}>
                                {retryReview.isPending ? "Autorizando…" : "Autorizar reenvio com possível cobrança"}
                            </Button>
                        </div>
                    )}
                    {levelUps.banner}
                    {state.me.isOwner && state.turn.opexActor?.failed && <OpexFailureBanner actor={state.turn.opexActor} retrying={opexActions.retry.isPending} skipping={opexActions.skip.isPending} onRetry={() => opexActions.retry.mutate(state.turn.opexActor!.memberId)} onSkip={() => opexActions.skip.mutate(state.turn.opexActor!.memberId)} />}
                    </>
                }
            />

            <div className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]" data-testid="game-grid">
                <section
                    aria-label="Mesa"
                    data-testid="game-panel"
                    className="flex h-[80dvh] min-h-[480px] flex-col overflow-hidden rounded-xl border bg-card/40 backdrop-blur lg:h-full lg:min-h-0"
                    style={{ borderColor: `${color}40` }}
                >
                    <GameMessageList
                        messages={messages}
                        myMemberId={state.me.memberId}
                        maddoxAvatarUrl={state.maddoxAvatarUrl}
                        color={color}
                        narrating={masterTurn && !state.turn.failed && !state.turn.awaitingChecks}
                        live={live}
                        opexActing={opexActingView(state)}
                        hasMore={hasMore}
                        loadingMore={loadingMore}
                        onLoadMore={() => void loadMore()}
                        replays={replays}
                        onRollCheck={async (checkId) => (await rollCheck.mutateAsync(checkId)).roll}
                        masterReviewing={Boolean(state.turn.masterReviewing)}
                        talk={talkBlock === null ? <MasterTalkButton blockReason={talkBlock} sending={talk.isPending} onSend={(text) => talk.mutateAsync(text)} open={talkOpen} onOpenChange={setTalkOpen} /> : null}
                        rest={{
                            isOwner: state.me.isOwner,
                            busy: rest.busy,
                            onRollHitDie: async (restId, characterId) => (await rest.roll.mutateAsync({ restId, characterId })).roll,
                            onDeclineHitDice: (restId, characterId) => rest.decline.mutate({ restId, characterId }),
                            onExchange: async (restId, characterId, text) => {
                                await rest.exchange.mutateAsync({ restId, characterId, text })
                            },
                            onFinishExchange: (restId, characterId, nothing) => rest.finish.mutate({ restId, characterId, nothing }),
                            onRetryPrep: (restId, characterId) => rest.retry.mutate({ restId, characterId }),
                            onSkipPrep: (restId, characterId) => rest.skip.mutate({ restId, characterId }),
                        }}
                        combat={{
                            isOwner: state.me.isOwner,
                            reacting: combatReact.isPending,
                            onRollAction: async (actionId) => (await combatRoll.mutateAsync({ kind: "action", id: actionId })).roll,
                            onRollCombat: async (rollId) => (await combatRoll.mutateAsync({ kind: "roll", id: rollId })).roll,
                            onCancelAction: (actionId) => combatCancel.mutate(actionId),
                            onSneakChoice: (actionId, add) => combatSneak.mutate({ id: actionId, add }),
                            sneakChoosing: combatSneak.isPending,
                            masterReviewing: Boolean(state.turn.masterReviewing),
                            onDecideReaction: (reactionId, escolha) => combatReact.mutate({ id: reactionId, escolha }),
                            answeringPrep: prepAnswer.isPending,
                            onAnswerPrep: async (prepId, text) => {
                                await prepAnswer.mutateAsync({ prepId, text })
                            },
                        }}
                        actionOptions={optionsView ? { view: optionsView, busy: send.isPending, onPick: (option) => onSend({ kind: "declaration", content: option }) } : null}
                        onLevelUp={(step) => levelUps.open(step)}
                        onRetryLevelUp={levelUps.retry}
                        retryingLevelUpId={levelUps.retryingId}
                    />
                    {levelUps.dialog}
                    {tactical && state.me.combat ? (
                        <>
                            {myCombatTurn ? (
                                <CombatActionBar
                                    me={state.me.combat}
                                    combat={tactical}
                                    color={color}
                                    busy={combatBusy}
                                    invalidReason={combatInvalid}
                                    onAct={onCombatAct}
                                    onEndTurn={(movimento) => combatEnd.mutate(movimento.trim() ? { movimento: movimento.trim() } : {})}
                                    onAsk={() => setTalkOpen(true)}
                                    onAdjust={async (input) => {
                                        try {
                                            await combatAdjust.mutateAsync(input)
                                            return true
                                        } catch {
                                            return false
                                        }
                                    }}
                                    adjusting={combatAdjust.isPending}
                                />
                            ) : (
                                <>
                                    {tactical.preparation && (tactical.preparation.blocked || stalledPreps.length > 0) && (
                                        <div className="space-y-1.5 border-t px-4 pt-3">
                                            <CombatPrepBlockedNotice preparation={tactical.preparation} isOwner={state.me.isOwner} retrying={prepRetry.isPending} skipping={prepSkip.isPending} onRetry={(prepId) => prepRetry.mutate(prepId)} onSkip={(prepId) => prepSkip.mutate(prepId)} />
                                            <CombatPrepStalledNotice stalled={stalledPreps} now={prepClock} isOwner={state.me.isOwner} restarting={prepRestart.isPending} skipping={prepSkip.isPending} onRestart={(prepId) => prepRestart.mutate(prepId)} onSkip={(prepId) => prepSkip.mutate(prepId)} />
                                        </div>
                                    )}
                                    <CombatWaitBar combat={tactical} isOwner={state.me.isOwner} recovering={recoveringCombatTurn} canAsk={talkBlock === null} onAsk={() => setTalkOpen(true)} />
                                </>
                            )}

                        </>
                    ) : (
                        <GameComposer blockedReason={composerBlockReason(state)} declared={state.me.declared} busy={send.isPending} onSend={onSend} invalidReason={invalidReason} focusKey={focusKey} />
                    )}
                    {!state.me.ready && (
                        <div className="border-t px-4 py-2.5">
                            <Button size="sm" asChild>
                                <Link href={maddoxRoutes.interview(state.campaignId, "personagem")}>
                                    <MessageCircle aria-hidden /> Entrevista do personagem
                                </Link>
                            </Button>
                        </div>
                    )}
                </section>
                <div className="space-y-6 lg:min-h-0 lg:overflow-y-auto" data-testid="game-tools">
                    <TurnPanel
                        state={state}
                        presence={presence}
                        color={color}
                        skipping={skip.isPending}
                        onSkip={(memberId) => skip.mutate(memberId)}
                        rollingFor={rollCheck.isPending}
                        onRollFor={(checkId, characterName) => rollCheck.mutate(checkId, { onSuccess: () => toast.success(`Teste rolado no lugar de ${characterName}`) })}
                        reprepping={prepReprepare.isPending}
                        onReprepare={(characterId, characterName) => prepReprepare.mutate(characterId, { onSuccess: () => toast.success(`A ficha de ${characterName} será preparada do zero no próximo combate`) })}
                    />
                    <NpcPanel
                        npcs={state.npcs}
                        color={color}
                        campaignId={state.campaignId}
                        portraits={state.sceneImages?.owner ? { canRequest: state.sceneImages.canRequestPortrait, requesting: portrait.isPending ? (portrait.variables ?? null) : null, onRequest: (npcId) => portrait.mutate(npcId) } : null}
                        manageOpex={Boolean(state.canManageOpexNpcs)}
                    />
                </div>
            </div>
        </motion.div>
    )
}

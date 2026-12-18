"use client"

import { maddoxRoutes } from "@/features/maddox/routes"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { motion } from "framer-motion"
import { ArrowLeft, BookOpen, CheckCircle2, Hourglass, Loader2, MessageCircle, Sparkles, UserRound } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Markdown } from "@/components/ui/opex/markdown"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useAuth } from "@/core/hooks/useAuth"
import { MADDOX_PROFILE_SECTIONS, MADDOX_SHEET_RIGORS, type MaddoxScriptKind, MADDOX_AVATAR_CONTEXT } from "../../constants"
import type { MaddoxCampaignDetailDto } from "../../campaign-types"
import { useMaddoxCampaign, useMaddoxCampaignsRealtime } from "../../hooks/useMaddoxCampaigns"
import { useMaddoxInterview } from "../../hooks/useMaddoxInterview"
import { InterviewChip, MemberAvatar, RigorChip, rigorColor } from "../campaigns/campaign-visuals"
import { InterviewComposer } from "./InterviewComposer"
import { AbilityScoresCard } from "./AbilityScoresCard"
import { HitPointsCard } from "./HitPointsCard"
import { InterviewMessageList } from "./InterviewMessageList"
import { InterviewProposalCard } from "./InterviewProposalCard"
import { CampaignChatHeader } from "../CampaignChatHeader"

const errorStatus = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status

const TITLES: Record<MaddoxScriptKind, string> = { scenario: "Entrevista de cenário", character: "Entrevista de personagem" }

/** `/campanhas-maddox/[id]/entrevista/(cenario|personagem)`: conversa com o Maddox entrevistador. */
export function InterviewPage({ campaignId, kind }: { campaignId: string; kind: MaddoxScriptKind }) {
    const { userId } = useAuth()
    const campaign = useMaddoxCampaign(campaignId)
    useMaddoxCampaignsRealtime(userId)

    if (campaign.isLoading) {
        return (
            <div className="space-y-6" aria-busy="true" aria-label="Carregando entrevista">
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-80 w-full rounded-xl" />
            </div>
        )
    }
    if (campaign.isError || !campaign.data) {
        return (
            <div className="space-y-6">
                <BackLink campaignId={campaignId} />
                {errorStatus(campaign.error) === 404 ? (
                    <EmptyState icon={MessageCircle} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." />
                ) : (
                    <ErrorState title="Não foi possível carregar a campanha" onRetry={() => void campaign.refetch()} />
                )}
            </div>
        )
    }
    return <InterviewGate campaign={campaign.data} kind={kind} userId={userId} />
}

function BackLink({ campaignId }: { campaignId: string }) {
    return (
        <Link href={maddoxRoutes.detail(campaignId)} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à campanha
        </Link>
    )
}

/**
 * Pré-requisitos antes da conversa: dono no cenário; cenário pronto no personagem. O personagem nasce quando a
 * entrevista começa (DND-31): não há formulário de nome e retrato.
 */
function InterviewGate({ campaign, kind, userId }: { campaign: MaddoxCampaignDetailDto; kind: MaddoxScriptKind; userId: string | null }) {
    const header = <InterviewHeader campaign={campaign} kind={kind} />
    if (kind === "scenario" && campaign.myRole !== "owner") {
        return (
            <Shell campaignId={campaign.id} header={header}>
                <EmptyState icon={Hourglass} title="Só o dono define o cenário" description={`${campaign.ownerName} conversa com o Maddox para definir o cenário. Depois disso, você faz a entrevista do seu personagem.`} />
            </Shell>
        )
    }
    if (kind === "character" && campaign.scenarioStatus !== "done") {
        return (
            <Shell campaignId={campaign.id} header={header}>
                <EmptyState icon={Hourglass} title="Aguardando o cenário" description="A entrevista de personagem começa depois que o dono da campanha definir o cenário com o Maddox." />
            </Shell>
        )
    }
    return <InterviewConversation campaign={campaign} kind={kind} userId={userId} header={header} />
}

function Shell({ campaignId, header, children }: { campaignId: string; header: React.ReactNode; children: React.ReactNode }) {
    return (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6" data-testid="interview-page">
            <BackLink campaignId={campaignId} />
            {header}
            {children}
        </motion.div>
    )
}

function InterviewHeader({ campaign, kind }: { campaign: MaddoxCampaignDetailDto; kind: MaddoxScriptKind }) {
    const color = rigorColor(campaign.rigor)
    const status = kind === "scenario" ? campaign.scenarioStatus : (campaign.myCharacter?.interviewStatus ?? "pending")
    return (
        <header className="relative overflow-hidden rounded-xl border border-white/10 p-5" style={{ background: `radial-gradient(circle at 10% 0%, ${color}40, transparent 60%)`, boxShadow: `inset 3px 0 0 ${color}` }}>
            <h1 className="flex items-center gap-2 text-xl font-bold text-white">
                {kind === "scenario" ? <BookOpen className="h-5 w-5 shrink-0" style={{ color }} aria-hidden /> : <UserRound className="h-5 w-5 shrink-0" style={{ color }} aria-hidden />}
                <span className="truncate">{TITLES[kind]}</span>
            </h1>
            <p className="mt-1 truncate text-sm text-white/70">
                {campaign.name}
                {kind === "character" && campaign.myCharacter?.name ? ` · ${campaign.myCharacter.name}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <RigorChip rigor={campaign.rigor} />
                <InterviewChip status={status} />
            </div>
        </header>
    )
}

/**
 * Conversa em tela inteira: cabeçalho compacto e fixo e o chat ocupando o resto da área visível. No desktop a
 * coluna tem a altura exata da área útil (7rem = header do app 4rem + padding do `<main>` 1,5rem × 2), sem
 * desconto fixo pelo cabeçalho; no celular, 6rem (padding de 1rem × 2). A faixa "Visualizar como" (só na simulação) entra pela
 * variável `--view-as-banner-height`, publicada por ela com a altura real, e o aviso de termos pendentes
 * (`--legal-notice-height`, DND-79).
 */
function ChatShell({ campaign, kind, children }: { campaign: MaddoxCampaignDetailDto; kind: MaddoxScriptKind; children: React.ReactNode }) {
    const color = rigorColor(campaign.rigor)
    const status = kind === "scenario" ? campaign.scenarioStatus : (campaign.myCharacter?.interviewStatus ?? "pending")
    const subtitle = `${campaign.name}${kind === "character" && campaign.myCharacter?.name ? ` · ${campaign.myCharacter.name}` : ""}`
    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex h-[calc(100dvh_-_6rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))] min-h-[480px] flex-col gap-3 lg:h-[calc(100dvh_-_7rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))] lg:min-h-[640px]"
            data-testid="interview-page"
            data-layout="fill"
        >
            <CampaignChatHeader
                campaignId={campaign.id}
                color={color}
                icon={kind === "scenario" ? BookOpen : UserRound}
                title={TITLES[kind]}
                subtitle={subtitle}
                chips={
                    <>
                        <RigorChip rigor={campaign.rigor} />
                        <InterviewChip status={status} />
                    </>
                }
            />
            <div className="min-h-0 flex-1" data-testid="interview-chat-area">
                {children}
            </div>
        </motion.div>
    )
}

function InterviewConversation({ campaign, kind, userId, header }: { campaign: MaddoxCampaignDetailDto; kind: MaddoxScriptKind; userId: string | null; header: React.ReactNode }) {
    const router = useRouter()
    const { query, live, start, send, retry, complete, rollAbility, resetRolls, submitScores, rollHitPoint, submitHitPoints } = useMaddoxInterview(campaign.id, kind, userId)
    const color = rigorColor(campaign.rigor)

    if (query.isLoading) {
        return (
            <Shell campaignId={campaign.id} header={header}>
                <Skeleton className="h-80 w-full rounded-xl" aria-label="Carregando conversa" />
            </Shell>
        )
    }
    if (query.isError || !query.data) {
        return (
            <Shell campaignId={campaign.id} header={header}>
                <ErrorState title="Não foi possível carregar a entrevista" onRetry={() => void query.refetch()} />
            </Shell>
        )
    }

    const interview = query.data.interview
    const messages = interview?.messages ?? []
    const shown = live.pendingUser && !messages.some((message) => message.id === live.pendingUser!.id) ? [...messages, live.pendingUser] : messages
    const busy = live.streaming || Boolean(interview?.generating)
    const last = messages[messages.length - 1]
    const proposal = interview?.status === "proposed" && last?.role === "maddox" && last.proposal && !live.streaming

    if (!interview && !live.streaming) {
        return (
            <Shell campaignId={campaign.id} header={header}>
            <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-6 text-center">
                <Sparkles className="mx-auto h-8 w-8" style={{ color }} aria-hidden />
                <div className="space-y-1">
                    <p className="text-base font-semibold text-white">{kind === "scenario" ? "Vamos criar o mundo da campanha" : "Vamos dar vida ao seu personagem"}</p>
                    <p className="text-sm text-white/60">
                        {kind === "scenario"
                            ? "O Maddox vai conversar com você sobre o universo, o tom e a situação inicial da história. Ao começar, o grau de rigor fica travado."
                            : `O Maddox vai conversar com você sobre o nome, a origem, a personalidade e as capacidades do personagem${MADDOX_SHEET_RIGORS.includes(campaign.rigor) ? " e preparar a ficha do D&D" : ""}. Ao concluir, ele pinta o retrato do personagem.`}
                    </p>
                </div>
                <Button onClick={() => void start()}>
                    <MessageCircle aria-hidden /> Começar entrevista
                </Button>
            </div>
            </Shell>
        )
    }

    if (interview?.status === "done") {
        return (
            <Shell campaignId={campaign.id} header={header}>
            <div className="space-y-6">
                <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex items-center gap-2 text-sm text-white/80">
                        <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color }} aria-hidden /> Entrevista concluída. {kind === "scenario" ? "O cenário está salvo na campanha." : "Seu personagem está pronto para entrar no jogo."}
                    </p>
                    <Button variant="outline" onClick={() => router.push(maddoxRoutes.detail(campaign.id))}>
                        Voltar à campanha
                    </Button>
                </div>
                {kind === "scenario" ? <ScenarioSummary campaign={campaign} /> : <ProfileSummary campaign={campaign} />}
            </div>
            </Shell>
        )
    }

    return (
        <ChatShell campaign={campaign} kind={kind}>
        <section
            aria-label="Entrevista com o Maddox"
            data-testid="interview-panel"
            className="flex h-full flex-col overflow-hidden rounded-xl border bg-card/40 backdrop-blur"
            style={{ borderColor: `${color}40` }}
        >
            <InterviewMessageList
                messages={shown}
                liveText={busy ? live.liveText : null}
                maddoxAvatarUrl={query.data.maddoxAvatarUrl}
                color={color}
                onRetry={() => void retry()}
                retrying={live.streaming}
                renderAfter={(message) =>
                    message.abilityScores || message.hitPoints ? (
                        <>
                            {message.abilityScores && (
                                <AbilityScoresCard
                                    card={message.abilityScores}
                                    rolls={interview?.abilityRolls ?? null}
                                    color={color}
                                    disabled={busy || complete.isPending}
                                    onRoll={rollAbility}
                                    onReset={() => resetRolls.mutate()}
                                    resetting={resetRolls.isPending}
                                    onSubmit={(method, scores) => void submitScores(method, scores)}
                                />
                            )}
                            {message.hitPoints && (
                                <HitPointsCard card={message.hitPoints} color={color} disabled={busy || complete.isPending} onRoll={rollHitPoint} onSubmit={(choices) => void submitHitPoints(choices)} />
                            )}
                        </>
                    ) : null
                }
            />
            {proposal && (
                <InterviewProposalCard
                    kind={kind}
                    pending={complete.isPending}
                    disabled={busy}
                    onConfirm={() => complete.mutate(undefined, { onSuccess: () => router.push(maddoxRoutes.detail(campaign.id)) })}
                />
            )}
            {complete.isPending && (
                <p className="flex items-center gap-2 px-4 pb-2 text-sm text-white/60" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> O Maddox está consolidando a entrevista…
                </p>
            )}
            <InterviewComposer
                disabled={busy || complete.isPending}
                busy={live.streaming}
                placeholder={proposal ? "Peça ajustes ao Maddox, se quiser…" : "Responda ao Maddox…"}
                onSend={send}
                focusKey={[...messages].reverse().find((message) => message.role === "maddox")?.id ?? ""}
            />
        </section>
        </ChatShell>
    )
}

function ScenarioSummary({ campaign }: { campaign: MaddoxCampaignDetailDto }) {
    return (
        <section className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-5" aria-label="Cenário da campanha">
            <Markdown lineAction={null}>{campaign.setting || "Cenário ainda não salvo."}</Markdown>
            {campaign.openingSituation && (
                <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-white">Situação inicial</h2>
                    <Markdown lineAction={null}>{campaign.openingSituation}</Markdown>
                </div>
            )}
        </section>
    )
}

function ProfileSummary({ campaign }: { campaign: MaddoxCampaignDetailDto }) {
    const character = campaign.myCharacter
    const profile = character?.profile ?? {}
    const generating = character?.portraitStatus === "pending" || character?.portraitStatus === "generating"
    return (
        <section className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-5" aria-label="Perfil do personagem">
            {character && (
                <div className="flex items-center gap-3">
                    <MemberAvatar name={character.name} imageUrl={character.portraitUrl} color={rigorColor(campaign.rigor)} context={MADDOX_AVATAR_CONTEXT.mine} className="h-16 w-16" />
                    <div className="min-w-0">
                        <p className="truncate text-base font-semibold text-white">{character.name}</p>
                        {generating && (
                            <p className="flex items-center gap-1 text-xs text-white/60" data-testid="portrait-generating">
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> O Maddox está pintando o retrato do personagem…
                            </p>
                        )}
                        {character.portraitStatus === "failed" && !character.portraitUrl && <p className="text-xs text-white/60">Não foi possível gerar o retrato. Tente de novo pela página da campanha.</p>}
                    </div>
                </div>
            )}
            {MADDOX_PROFILE_SECTIONS.map((item) =>
                profile[item.key] ? (
                    <div key={item.key} className="space-y-1">
                        <h2 className="text-sm font-semibold text-white">{item.label}</h2>
                        <Markdown lineAction={null}>{profile[item.key]!}</Markdown>
                    </div>
                ) : null,
            )}
            {campaign.myCharacter?.sheetSlug && (
                <Link href={`/sheets/${campaign.myCharacter.sheetSlug}`} className="inline-flex text-sm font-medium text-primary hover:underline">
                    Abrir ficha do D&D
                </Link>
            )}
        </section>
    )
}

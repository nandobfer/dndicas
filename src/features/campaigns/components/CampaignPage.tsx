"use client"
import { useContext, useRef, useState, lazy, Suspense } from "react"
import { CampaignScope, CampaignQuery } from "./call/CampaignCallProvider"
import { isAxiosError } from "axios"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Archive, ArrowLeft, Compass, DoorOpen, Flag, Pencil, Swords, UserMinus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import {
    CampaignHeader,
    CampaignLobbyLayout,
    CampaignParticipantRow,
    CampaignParticipants,
} from "@/features/campaign-shared/components/CampaignLobbyLayout"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { CampaignInvitePanel } from "@/features/campaign-shared/components/CampaignInvitePanel"
import { withBasePath } from "@/lib/base-path"
import { useCampaignAction, useInviteLink, type Action } from "../hooks/useCampaigns"
import { useTableOpening } from "../hooks/useTableTelemetry"
import { useCampaignPresence, presenceLabel } from "../hooks/useCampaignRealtime"
import { useCampaignReadiness } from "../hooks/useCampaignReadiness"
import { campaignRoutes } from "../routes"
import { CampaignDialog } from "./CampaignDialog"
import {CampaignCall} from './call/CampaignCall'
import { History } from './recordings/History'
import { CampaignJournalButton } from "./journal/JournalWindow"
import { CampaignBadges } from "./CampaignCard"
import { StoryDialog } from "./conclusion/StoryChoice"
import { createdLabel } from "../adventures/labels"
import { CAMPAIGN_FORMAT_TEXTS } from "../format/constants"
import { defaultsSummary } from "../format/view"
import { looksOneShot, showsPlanning } from "../oneshot/rules"
import { ParticipantColorPicker } from "./ParticipantColorPicker"
import { CopiesPanel } from "./adventures/CopyProgress"
import { CopyWizard } from "./adventures/CopyWizard"
import { ReplayButton } from "./adventures/ReplayButton"
import { TimingSummary } from "./adventures/timing/TimingSummary"
import { askCharacter, askSheet, type CharacterRequest } from "./lobby/character-request"
import { GroupReadiness } from "./lobby/GroupReadiness"
import { LobbyPresentation } from "./lobby/LobbyPresentation"
import { MemberSignals } from "./lobby/MemberSignals"
import { PlayerNextStep } from "./lobby/PlayerNextStep"
import { CampaignPreparation } from "./preparation/CampaignPreparation"
import { PreparationSkeleton } from "./preparation/PreparationSkeletons"

function InvitePanel({ id }: { id: string }) {
    const { link, rotate } = useInviteLink(id)
    const url = link.data?.token ? window.location.origin + withBasePath(campaignRoutes.invite(link.data.token)) : ""
    return (
        <CampaignInvitePanel
            open
            link={link}
            rotate={rotate}
            url={url}
            description="Envie este link para quem você quer convidar para a campanha."
        />
    )
}
const confirmations = {
    archive: ["Arquivar campanha", "A campanha ficará disponível para consulta e não aceitará novos participantes."],
    archiveAdventure: ["Arquivar aventura", "Ela ficará disponível para consulta e ainda poderá ser usada em outras campanhas. As que já nasceram dela não mudam."],
    leave: ["Sair da campanha", "Você perderá o acesso à campanha e precisará de um convite válido para retornar. Um personagem preparado pelo mestre volta a ficar livre para o grupo."],
    remove: ["Remover jogador", "O jogador perderá o acesso e não poderá retornar por convite. O personagem preparado que estiver com ele volta a ficar livre."],
}
const Table = lazy(() => import("./table/CampaignTable"))
export function CampaignPage({ campaignId, table = false }: { campaignId: string; table?: boolean }) {
    const id = campaignId.toLowerCase()
    const query = useContext(CampaignQuery)
    const content = <CampaignContent id={id} table={table} />
    return query ? content : <CampaignScope id={id}>{content}</CampaignScope>
}
function CampaignContent({ id, table }: { id: string; table: boolean }) {
    const router = useRouter(),
        query = useContext(CampaignQuery)!,
        action = useCampaignAction(id)
    const campaign = query.data,
        online = useCampaignPresence(query.isError ? undefined : campaign, table && campaign?.status === "active")
    const unavailable = !!query.error && (!campaign || (isAxiosError(query.error) && [401, 403, 404].includes(query.error.response?.status ?? 0)))
    const signals = useTableOpening(table, { error: unavailable ? query.error : undefined, absent: !!campaign && (campaign.status !== "active" || campaign.kind === "adventure") })
    const [creating, setCreating] = useState(false)
    const [ending, setEnding] = useState(false)
    const [editing, setEditing] = useState(false),
        [confirm, setConfirm] = useState<Exclude<Action, { kind: "color" }>>()
    const lobby = !!campaign && !unavailable && !table && campaign.status === "active" && campaign.kind !== "adventure"
    const readiness = useCampaignReadiness(campaign, lobby)
    const [request, setRequest] = useState<CharacterRequest>()
    const invite = useRef<HTMLDivElement>(null)
    const back = (
        <Button asChild variant="ghost">
            <Link href={campaignRoutes.list()}>
                <ArrowLeft />
                Voltar para Campanhas
            </Link>
        </Button>
    )
    const retry = () => {
        signals?.reopen()
        void query.refetch()
    }
    if (query.isLoading)
        return (
            <div role="status" aria-busy="true" aria-label="Carregando campanha" className="min-w-0 space-y-6">
                <Skeleton className="h-9 w-48" />
                <div className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-5">
                    <Skeleton className="h-8 w-2/3 max-w-md" />
                    <div className="flex gap-2">
                        <Skeleton className="h-6 w-20 rounded-full" />
                        <Skeleton className="h-6 w-24 rounded-full" />
                    </div>
                    <Skeleton className="h-4 w-40" />
                </div>
                <div className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-5">
                    <Skeleton className="h-5 w-36" />
                    {[0, 1].map((i) => (
                        <div key={i} className="flex items-center gap-3">
                            <Skeleton className="size-11 rounded-full" />
                            <div className="space-y-1.5">
                                <Skeleton className="h-4 w-32" />
                                <Skeleton className="h-3 w-24" />
                            </div>
                        </div>
                    ))}
                </div>
                <PreparationSkeleton />
            </div>
        )
    if (!campaign || unavailable)
        return (
            <>
                {back}
                {isAxiosError(query.error) && query.error.response?.status === 404 ? (
                    <EmptyState icon={Swords} title="Campanha não encontrada" description="Confira o endereço ou peça um convite ao mestre." />
                ) : (
                    <ErrorState title="Não foi possível abrir a campanha" onRetry={retry} />
                )}
            </>
        )
    const active = campaign.status === "active",
        owner = campaign.me.role === "owner",
        adventure = campaign.kind === "adventure"
    const texts = CAMPAIGN_FORMAT_TEXTS[looksOneShot(campaign) ? "one_shot" : "campaign"]
    const question = confirm && confirmations[confirm.kind === "archive" && adventure ? "archiveAdventure" : confirm.kind]
    if (active && table && !adventure)
        return (
            <Suspense fallback={<Skeleton className="h-72" />}>
                <Table key={`${id}:${campaign.me.id}`} campaign={campaign} presence={online} paused={query.isError} signals={signals} />
            </Suspense>
        )
    return (
        <CampaignLobbyLayout back={back}>
            <CampaignHeader
                color={campaign.me.primaryColor}
                name={campaign.name}
                badges={<CampaignBadges campaign={campaign} />}
                actions={
                    <>
                        {owner && (adventure ? campaign.adventure?.played : campaign.concluded) && <ReplayButton source={campaign} />}
                        {adventure && owner && !campaign.adventure?.played && (
                            <Button onClick={() => setCreating(true)}>
                                <Swords />
                                {texts.create}
                            </Button>
                        )}
                        {active && !adventure && (
                            <Button asChild>
                                <Link href={campaignRoutes.table(id)}>
                                    <Swords />
                                    Entrar na mesa
                                </Link>
                            </Button>
                        )}
                        {owner && (
                            <Button asChild variant="outline">
                                <Link href={campaignRoutes.preparation(id)}>
                                    <Compass />
                                    Preparação
                                </Link>
                            </Button>
                        )}
                        <CampaignJournalButton campaignId={id} size="default" />
                        {owner && campaign.concluded && (
                            <Button asChild variant="outline">
                                <Link href={campaignRoutes.conclusion(id)}>
                                    <Flag />
                                    Final da história
                                </Link>
                            </Button>
                        )}
                        {owner && active && !adventure && !campaign.concluded && (
                            <Button variant="outline" onClick={() => setEnding(true)}>
                                <Flag />
                                Concluir ou continuar
                            </Button>
                        )}
                        {active && owner && (
                            <>
                                <Button variant="outline" onClick={() => setEditing(true)}>
                                    <Pencil />
                                    Editar
                                </Button>
                                <Button variant="outline" onClick={() => setConfirm({ kind: "archive" })}>
                                    <Archive />
                                    {adventure ? "Arquivar aventura" : "Arquivar campanha"}
                                </Button>
                            </>
                        )}
                        {!owner && (
                            <Button variant="outline" onClick={() => setConfirm({ kind: "leave" })}>
                                <DoorOpen />
                                Sair da campanha
                            </Button>
                        )}
                    </>
                }
            >
                <p className="text-sm text-white/70">Mestre: {campaign.ownerName}</p>
                {showsPlanning(campaign) && campaign.defaults && defaultsSummary(campaign.defaults) && <p className="text-sm text-white/70">{defaultsSummary(campaign.defaults)}</p>}
                {campaign.description && <p className="whitespace-pre-wrap break-words text-sm">{campaign.description}</p>}
                {campaign.coverUrl && (
                    <img className="max-h-60 w-full rounded-lg object-cover" src={campaign.coverUrl} alt={`Capa de ${campaign.name}`} />
                )}
            </CampaignHeader>
            {adventure && (
                <section aria-label="Sobre a aventura" className="space-y-2 rounded-2xl border border-white/10 bg-black/20 p-5 text-sm text-white/80">
                    <p>Uma aventura guarda só a preparação. Para jogar, crie uma {texts.noun} com ela: cada grupo segue separado dos outros.</p>
                    {campaign.adventure?.created.length ? (
                        <p>
                            {createdLabel(campaign.format)}:{" "}
                            {campaign.adventure.created.map((row, i) => (
                                <span key={row.id}>
                                    {i > 0 && ", "}
                                    <Link href={campaignRoutes.detail(row.id)} className="text-white underline-offset-2 hover:underline">
                                        {row.name}
                                    </Link>
                                </span>
                            ))}
                        </p>
                    ) : null}
                    {owner && <TimingSummary campaignId={id} />}
                </section>
            )}
            {adventure && <CopiesPanel campaignId={id} />}
            {!adventure && <LobbyPresentation campaign={campaign} />}
            {lobby && !owner && <PlayerNextStep campaign={campaign} readiness={readiness} go={(action) => setRequest(askCharacter(action))} />}
            {lobby && owner && (
                <GroupReadiness
                    campaign={campaign}
                    readiness={readiness}
                    invite={() => {
                        invite.current?.focus({ preventScroll: true })
                        invite.current?.scrollIntoView({ block: "center" })
                    }}
                    prepare={() => setRequest(askCharacter("pregens"))}
                />
            )}
            {!adventure && <CampaignParticipants
                count={campaign.members.length}
                description={active ? "Mestre e jogadores desta campanha." : "Campanha arquivada. Disponível apenas para consulta."}
                aside={
                    active && (
                        <div className="min-w-0 space-y-6">
                            {owner && (
                                <div ref={invite} tabIndex={-1} aria-label="Convite da campanha" role="group" className="scroll-mt-24 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                                    <InvitePanel id={id} />
                                </div>
                            )}
                            <ParticipantColorPicker key={campaign.me.primaryColor} id={id} color={campaign.me.primaryColor} />
                        </div>
                    )
                }
            >
                {campaign.members.map((m) => {
                    const signals = lobby ? readiness.data?.members.find((row) => row.memberId === m.id) : undefined
                    return (
                    <CampaignParticipantRow key={m.id}>
                        <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-11" />
                        <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                                {m.name}
                                {m.id === campaign.me.id && " · Você"}
                            </p>
                            <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                                <span className="size-2 rounded-full border" style={{ backgroundColor: m.primaryColor }} />
                                {m.role === "owner" ? "Mestre" : "Jogador"} ·{" "}
                                <span className={online?.online.includes(m.userId) ? "text-emerald-400" : ""}>
                                    {presenceLabel(online, m.userId)}
                                </span>
                            </p>
                            {signals && <MemberSignals member={signals} openSheet={(sheet) => setRequest(askSheet(sheet))} />}
                        </div>
                        {owner && active && m.role === "player" && (
                            <Button
                                variant="ghost"
                                aria-label={`Remover ${m.name}`}
                                onClick={() => setConfirm({ kind: "remove", memberId: m.id })}
                            >
                                <UserMinus />
                                Remover
                            </Button>
                        )}
                    </CampaignParticipantRow>
                    )
                })}
            </CampaignParticipants>}
            {adventure ? null : active ? <CampaignCall /> : <History campaign={campaign} />}
            {query.isError && <p role="alert">Não foi possível atualizar a campanha. Salvamento pausado até a reconexão.</p>}
            {!adventure && <CampaignPreparation key={`${id}:${campaign.me.id}:${campaign.status}`} campaign={campaign} paused={query.isError} presence={online} request={request} />}
            {creating && <CopyWizard kind="campaign" source={{ id, name: campaign.name, format: campaign.format }} close={() => setCreating(false)} />}
            {ending && <StoryDialog campaignId={id} onEdit={() => setEditing(true)} onClose={() => setEnding(false)} />}
            {editing && active && owner && (
                <CampaignDialog campaign={campaign} close={() => setEditing(false)} saved={() => setEditing(false)} />
            )}
            {confirm && question && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirm(undefined)
                    }}
                    title={question[0] + "?"}
                    description={question[1]}
                    items={confirm.kind === "remove" ? campaign.members.filter((m) => m.id === confirm.memberId).map((m) => m.name) : undefined}
                    confirmLabel={question[0]}
                    variant="destructive"
                    pending={action.isPending}
                    onConfirm={() =>
                        action.mutate(confirm, {
                            onSuccess: () => {
                                setConfirm(undefined)
                                if (confirm.kind === "leave") router.replace(campaignRoutes.list())
                            },
                        })
                    }
                />
            )}
        </CampaignLobbyLayout>
    )
}

"use client"

import { useMemo, type ReactNode } from "react"
import { BookOpenText, Gift, ListChecks, NotebookPen, Play, RotateCcw, Users } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { useActivationHeld } from "../../hooks/useActivateScene"
import { clockOffset, usePlay, usePlayActions, usePlays, usePlayScript, type PlayQueueControl } from "../../hooks/useCampaignPlay"
import { usePlayPacing } from "../../hooks/usePlayPacing"
import type { SetShield, ShieldState } from "../../hooks/useShieldState"
import type { PlayDto, PlayScriptDto } from "../../play/dto"
import { preview, queueOf, shownSetting, type Refused } from "../../play/queue"
import { emptyPlay, renew } from "../../play/rules"
import type { PlayCommand } from "../../play/types"
import { commandText, shieldTarget } from "../../play/view"
import type { Campaign } from "../../types"
import { JournalMasterProvider } from "../journal/JournalMasterProvider"
import { PreparationLoading } from "../preparation/PreparationSkeletons"
import { PreparationLinks } from "../preparation/world/PreparationLinks"
import { WindowFooter, WindowTabs } from "../window"
import { QuickNote } from "./QuickNote"
import { PlayStatus, RefusedList, SaveStatus, ShieldPicker } from "./ShieldHeader"
import { ShieldCast } from "./ShieldCast"
import { ShieldHandouts } from "./ShieldHandouts"
import { ShieldLog } from "./ShieldLog"
import { ShieldPacing } from "./ShieldPacing"
import { ShieldProvider, type Shield } from "./shield-context"
import { ShieldResume } from "./ShieldResume"
import { ShieldRoute } from "./ShieldRoute"
import { ShieldScenes } from "./ShieldScenes"

interface Props {
    campaign: Campaign
    paused: boolean
    view: ShieldState
    set: SetShield
    queue: PlayQueueControl
    openScript: (sessionId: string) => void
    openScenes: () => void
}

const ShieldSkeleton = () => (
    <PreparationLoading label="Carregando o escudo" className="space-y-3">
        <Skeleton className="h-10 bg-white/[0.07]" />
        <Skeleton className="h-9 bg-white/[0.07]" />
        <Skeleton className="h-24 bg-white/[0.07]" />
        <Skeleton className="h-40 bg-white/[0.07]" />
    </PreparationLoading>
)

/** O que a janela mostra: qual partida ou sessão, e o conteúdo dela. Um dado que já chegou não some quando a conexão cai. */
export function ShieldWindow(props: Props) {
    const { campaign, view, set } = props
    const list = usePlays(campaign.id)
    const summary = useCampaignJournalSummary(campaign.id)
    const target = list.data ? shieldTarget(list.data, view) : null
    const play = usePlay(campaign.id, target?.type === "play" ? target.id : null)
    const script = usePlayScript(campaign.id, target?.type === "session" ? target.id : null)
    const loaded = target?.type === "play" ? play : script
    const failed = list.data ? (summary.data ? (loaded.data ? null : loaded.isError ? loaded : null) : summary.isError ? summary : null) : list.isError ? list : null
    if (failed) return <ErrorState title="Não foi possível abrir o escudo" description={apiErrorMessage(failed.error, "Tente de novo.")} onRetry={() => void failed.refetch()} />
    if (!list.data || !summary.data) return <ShieldSkeleton />
    if (!target)
        return <EmptyState icon={BookOpenText} title="Nenhuma sessão no plano" description="Crie uma sessão na linha do tempo da preparação para conduzi-la por aqui." />
    const stale = list.isError || loaded.isError
    return (
        <JournalMasterProvider summary={summary.data}>
            <PreparationLinks campaignId={campaign.id}>
                <div className="flex min-h-full flex-col gap-3">
                    <ShieldPicker list={list.data} target={target} set={set} />
                    {stale && <p className="text-xs text-amber-200">Sem atualização do servidor. O que está na tela pode ser antigo.</p>}
                    {!loaded.data ? (
                        <ShieldSkeleton />
                    ) : (
                        <ShieldBody
                            key={`${target.type}:${target.id}`}
                            {...props}
                            canEdit={list.data.canEdit}
                            busyElsewhere={list.data.open !== null}
                            dto={target.type === "play" ? (play.data ?? null) : null}
                            offset={clockOffset(play)}
                            script={target.type === "play" ? play.data!.script : script.data!}
                        />
                    )}
                </div>
            </PreparationLinks>
        </JournalMasterProvider>
    )
}

function ShieldBody({ campaign, paused, view, set, queue, openScript, openScenes, canEdit, busyElsewhere, dto, offset, script }: Props & { canEdit: boolean; busyElsewhere: boolean; dto: PlayDto | null; offset: number; script: PlayScriptDto }) {
    const actions = usePlayActions(campaign.id)
    const id = dto?.play.id ?? null
    const own = useMemo(() => queueOf(queue.queue, id ?? ""), [queue.queue, id])
    const saved = dto?.state
    const state = useMemo(() => (saved ? preview(saved, own, offset) : emptyPlay()), [saved, own, offset])
    const pacing = usePlayPacing(dto, state, offset)
    const send = (command: PlayCommand) => {
        // O aviso dispensado é o do ajuste que está na tela: um da fila, ou o que o servidor já confirmou.
        if (id) queue.add(id, command.type === "pace-dismiss" && saved ? { ...command, setting: shownSetting(saved, own) } : command)
    }
    const running = canEdit && dto?.play.status === "open"
    const shield: Shield = { campaign, script, play: dto, state, pacing, running, writable: canEdit && dto !== null, paused, unsent: own.pending.length > 0, view, set, send, openScript, openScenes }

    const held = useActivationHeld(campaign)
    const refused = own.refused.map((item: Refused) => {
        const { command } = item
        // O registro que a edição mudava não existe mais: o texto volta como um novo.
        const lost = command.type === "note-edit" && !state.notes.some((note) => note.id === command.id)
        const next: PlayCommand | null = lost ? { type: "note-add", id: randomId(), kind: command.kind, text: command.text, sceneId: null } : renew(state, command)
        const again = () => {
            queue.discard(item.operation)
            if (next) send(next)
        }
        return { operation: item.operation, text: commandText(command, script), reason: item.reason, again: next && !(held && next.type === "current") && (running || (shield.writable && "id" in next)) ? again : null, discard: () => queue.discard(item.operation) }
    })
    const start = async () => {
        if (script.session.id === null) return
        const started = await actions.run({ type: "start", sessionId: script.session.id })
        if (started) set({ playId: null, sessionId: null })
    }
    const tab = (content: ReactNode) => <ShieldProvider value={shield}>{content}</ShieldProvider>
    return (
        <>
            {dto ? (
                <PlayStatus
                    campaignId={campaign.id}
                    dto={dto}
                    busy={actions.busy}
                    unsent={own.pending.length > 0}
                    paused={paused}
                    // Fixada antes: o aviso do encerramento pode chegar antes da resposta, e ela não pode dar lugar à próxima sessão.
                    onEnding={() => set({ playId: dto.play.id })}
                />
            ) : (
                <p className="text-xs text-white/60">{script.session.chapter && `${script.session.chapter} · `}Só consulta: nada é salvo até você começar a partida.</p>
            )}
            {tab(<ShieldRoute />)}
            {tab(<ShieldPacing />)}
            {running && dto.changed && view.tab !== "log" && (
                <p className="flex flex-wrap items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/70">
                    <span className="mr-auto">O roteiro mudou depois que a partida começou.</span>
                    <Button size="sm" variant="ghost" onClick={() => set({ tab: "log" })}>
                        Ver opções
                    </Button>
                </p>
            )}
            <SaveStatus queue={own} waiting={queue.waiting} retry={queue.retry} />
            <RefusedList items={refused} />
            <WindowTabs
                label="Escudo do Mestre"
                active={view.tab}
                onSelect={(next) => set({ tab: next })}
                tabs={[
                    { id: "resume", label: "Retomada", Icon: RotateCcw, content: tab(<ShieldResume />) },
                    { id: "scenes", label: "Cenas", Icon: ListChecks, content: tab(<ShieldScenes />) },
                    { id: "cast", label: "Elenco e pistas", Icon: Users, content: tab(<ShieldCast />) },
                    { id: "handouts", label: "Entregas", Icon: Gift, content: tab(<ShieldHandouts />) },
                    { id: "log", label: "Registro", Icon: NotebookPen, content: tab(<ShieldLog actions={actions} />) },
                ]}
            />
            {running ? (
                <WindowFooter sticky>{tab(<QuickNote />)}</WindowFooter>
            ) : canEdit && !dto ? (
                <WindowFooter sticky status={busyElsewhere ? "Encerre a partida em andamento para começar outra." : "Não troca o mapa da mesa, não grava e não muda o plano."}>
                    <Button disabled={actions.busy || paused || busyElsewhere} onClick={() => void start()}>
                        <Play aria-hidden /> Começar partida
                    </Button>
                </WindowFooter>
            ) : null}
        </>
    )
}

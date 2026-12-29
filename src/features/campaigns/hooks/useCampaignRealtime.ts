"use client"
import { useEffect, useState, useCallback } from "react"
import { useQuery, useQueryClient, type QueryFilters } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { acquireChannel, releaseChannel, getPusherClient, isPusherClientAvailable } from "@/lib/pusher/client"
import { campaignsPresenceChannel, campaignsUserChannel, tablePresenceChannel } from "@/lib/pusher/channel-names"
import { bindTable } from "../table/reconciliation"
import { campaignRoutes } from "../routes"
import { CAMPAIGN_EVENTS } from "../constants"
import type { Campaign } from "../types"
import { forgetMaps } from "@/features/desktop/map-cache"
import { campaignChronologyFilter, campaignJournalKey, resetJournalNotes } from "./useCampaignJournal"
import { campaignPlanKey } from "./useCampaignPlan"
import { campaignAtlasKey } from "./useCampaignAtlas"
import { campaignPlaysKey } from "./useCampaignPlay"
import type { ClosingDto } from "../play/dto"
import { clearHistoryNoteSources } from "./useCampaignHistory"
import { campaignArcsKey } from "./useCampaignArcs"
import { campaignDivergencesKey } from "./useCampaignDivergences"
import { campaignReconcileKey } from "./useReconciliation"
import { campaignCoherenceKey } from "./useCoherence"
import { campaignConclusionKey } from "./useConclusion"
import { campaignCastKey } from "./useCampaignCast"
import { campaignEncountersKey } from "./useCampaignEncounters"
import { campaignReadyKey } from "./useCampaignReady"
import { campaignOneShotKey } from "./useCampaignOneShot"
import { campaignRewardsKey } from "./useCampaignRewards"
import { campaignCopiesKey } from "./useAdventures"
import { campaignTimingKey } from "./useAdventureTiming"
import { campaignImprovisationsKey } from "./useImprovisations"
import { preparationOverviewKey } from "./useCampaignWorld"

export function useCampaignRealtime(userId: string | null | undefined, id?: string) {
    const [revokedId, setRevokedId] = useState<string>()
    const client = useQueryClient(),
        router = useRouter()
    const revoke = useCallback(
        (campaignId: string) => {
            void forgetMaps({ kind: "campaign", campaign: campaignId })
            client.removeQueries({ queryKey: ["campaigns", userId, campaignId] })
            client.removeQueries({ queryKey: ["campaigns", userId, "list"], type: "inactive" })
            // As execuções dela não podem continuar na tela.
            void client.resetQueries({ queryKey: campaignTimingKey(userId) })
            client.setQueryData<Campaign[]>(["campaigns", userId, "list"], (list) => list?.filter((item) => item.id !== campaignId))
            if (id === campaignId) {
                setRevokedId(campaignId)
                toast.info("Você não tem mais acesso a esta campanha.")
                router.replace(campaignRoutes.list())
            } else void client.invalidateQueries({ queryKey: ["campaigns", userId] })
        },
        [client, userId, id, router],
    )
    useEffect(() => {
        if (!userId || !isPusherClientAvailable()) return
        const name = campaignsUserChannel(userId),
            channel = acquireChannel(name)
        const refresh = () => {
            void client.invalidateQueries({ queryKey: ["campaigns", userId] })
        }
        const lost = ({ campaignId }: { campaignId: string }) => revoke(campaignId)
        const events = [CAMPAIGN_EVENTS.changed, CAMPAIGN_EVENTS.members, CAMPAIGN_EVENTS.color, "pusher:subscription_succeeded"]
        const invalidate =
            (section: string) =>
            ({ campaignId }: { campaignId: string }) => {
                const queryKey = ["campaigns", userId, campaignId, section]
                void client.invalidateQueries({ queryKey })
            }
        // A preparação do mestre mostra as fichas ligadas (e as que ainda não estão) ao mundo da campanha.
        const world = ({ campaignId }: { campaignId: string }) => {
            for (const section of ["world", "subjects"]) void client.invalidateQueries({ queryKey: [...campaignJournalKey(userId, campaignId), section] })
        }
        const overviewEvents = [CAMPAIGN_EVENTS.table, CAMPAIGN_EVENTS.scenes, CAMPAIGN_EVENTS.recording, CAMPAIGN_EVENTS.recordingHistory, CAMPAIGN_EVENTS.analysis, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.play]
        const overview = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaignId) })
        }
        // O plano mostra o que o diário diz que aconteceu e as cenas que cita.
        const planEvents = [CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.scenes]
        const plan = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignPlanKey(userId, campaignId) })
        }
        const characters = invalidate("characters"),
            maps = invalidate("maps"),
            editor = invalidate("editor"),
            npcs = invalidate("npcs"),
            pregens = invalidate("pregens"),
            analysis = invalidate("analysis"),
            // A linha do tempo traz resumos e links das análises e das gravações. Quem pode ter perdido um deles descarta o que tinha antes de reler.
            chronology = ({ campaignId }: { campaignId: string }, lost: boolean) => {
                const filter = campaignChronologyFilter(userId, campaignId)
                void (lost ? client.resetQueries(filter) : client.invalidateQueries(filter))
            },
            // O aviso do mestre traz a gravação; o do jogador só chega quando a publicação muda.
            published = (event: { campaignId: string; recordingId?: string }) => {
                analysis(event)
                chronology(event, !event.recordingId)
            },
            structure = invalidate("structure"),
            presentation = invalidate("presentation"),
            readiness = invalidate("readiness"),
            history = invalidate("history"),
            chapters = invalidate("chapters"),
            sessions = invalidate("sessions"),
            places = invalidate("scene-prep"),
            // A estruturação avisa quando um material usado ganha outra versão.
            materials = (event: { campaignId: string }) => {
                invalidate("materials")(event)
                structure(event)
                history(event)
                chapters(event)
            },
            // A revisão compara as propostas com o diário de agora.
            journal = (event: { campaignId: string; revoked?: true; noteRevoked?: true; news?: true }) => {
                // Quem perdeu o acesso não continua com o texto antigo na tela, nem se a nova leitura falhar.
                if (event.revoked) for (const section of ["journal", "analysis", "atlas", "network"]) void client.resetQueries({ queryKey: ["campaigns", userId, event.campaignId, section] })
                else if (event.noteRevoked) {
                    resetJournalNotes(client, userId, event.campaignId)
                    void client.resetQueries({ queryKey: ["campaigns", userId, event.campaignId, "analysis"] })
                    // Os handlers de histórico e partidas já releem os dados. Retira as fontes
                    // antes da releitura, sem apagar os DTOs que mantêm os formulários montados.
                    clearHistoryNoteSources(client, userId, event.campaignId)
                    const closing: QueryFilters = {
                        queryKey: campaignPlaysKey(userId, event.campaignId),
                        predicate: ({ queryKey }) => String(queryKey.at(-1)).startsWith("closing:"),
                    }
                    void client.cancelQueries(closing)
                    client.setQueriesData<ClosingDto>(closing, dto => dto && { ...dto, journal: [] })
                } else {
                    invalidate("journal")(event)
                    analysis(event)
                }
                if (event.news) toast.info("Há algo novo no seu diário.", { id: `journal-news-${event.campaignId}` })
                structure(event)
                history(event)
                chapters(event)
                sessions(event)
            }
        const control = ({ campaignId }: { campaignId: string }) => {
            const campaign = client.getQueryData<Campaign>(["campaigns", userId, campaignId])
            if (campaign?.me.role === "owner") npcs({ campaignId })
            else void client.resetQueries({ queryKey: ["campaigns", userId, campaignId, "npcs"] })
        }
        channel.bind(CAMPAIGN_EVENTS.characters, characters)
        channel.bind(CAMPAIGN_EVENTS.maps, maps)
        channel.bind(CAMPAIGN_EVENTS.characters, editor)
        channel.bind(CAMPAIGN_EVENTS.npcs, npcs)
        // A ficha aberta para comparar também segue o que o mestre muda.
        channel.bind(CAMPAIGN_EVENTS.pregens, pregens)
        channel.bind(CAMPAIGN_EVENTS.pregens, editor)
        channel.bind(CAMPAIGN_EVENTS.characters, world)
        channel.bind(CAMPAIGN_EVENTS.npcs, world)
        channel.bind(CAMPAIGN_EVENTS.control, control)
        channel.bind(CAMPAIGN_EVENTS.journal, journal)
        channel.bind(CAMPAIGN_EVENTS.analysis, published)
        channel.bind(CAMPAIGN_EVENTS.materials, materials)
        channel.bind(CAMPAIGN_EVENTS.structure, structure)
        // A reconstrução compara a proposta com o plano, as partidas e o diário de agora.
        const historyEvents = [CAMPAIGN_EVENTS.history, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.play]
        historyEvents.forEach((event) => channel.bind(event, history))
        // A revisão de um capítulo compara a proposta com o plano de agora.
        const chapterEvents = [CAMPAIGN_EVENTS.chapters, CAMPAIGN_EVENTS.plan]
        chapterEvents.forEach((event) => channel.bind(event, chapters))
        // As cenas do roteiro são as do plano, e o que a mesa tem para elas muda com cenas, imagens e NPCs.
        const sessionEvents = [CAMPAIGN_EVENTS.sessionPrep, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.scenes, CAMPAIGN_EVENTS.npcs, CAMPAIGN_EVENTS.media]
        sessionEvents.forEach((event) => channel.bind(event, sessions))
        channel.bind(CAMPAIGN_EVENTS.presentation, presentation)
        // Estar pronto depende da ficha, dos preparados livres e do fim da partida.
        const readinessEvents = [CAMPAIGN_EVENTS.readiness, CAMPAIGN_EVENTS.characters, CAMPAIGN_EVENTS.pregens, CAMPAIGN_EVENTS.play]
        readinessEvents.forEach((event) => channel.bind(event, readiness))
        // O elenco segue o roteiro, e as fichas e os tokens dele mudam na mesa.
        const castEvents = [CAMPAIGN_EVENTS.cast, ...sessionEvents, CAMPAIGN_EVENTS.journal]
        const cast = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignCastKey(userId, campaignId) })
        }
        castEvents.forEach((event) => channel.bind(event, cast))
        // O encontro junta roteiro, elenco, fichas do grupo e o que já está na mesa.
        const encounterEvents = [CAMPAIGN_EVENTS.encounters, CAMPAIGN_EVENTS.cast, CAMPAIGN_EVENTS.sessionPrep, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.scenes, CAMPAIGN_EVENTS.npcs, CAMPAIGN_EVENTS.characters, CAMPAIGN_EVENTS.maps]
        const encounters = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignEncountersKey(userId, campaignId) })
        }
        encounterEvents.forEach((event) => channel.bind(event, encounters))
        // O lugar de uma cena depende do mapa, da imagem e da cena da mesa que ele produziu.
        const placeEvents = [CAMPAIGN_EVENTS.scenePrep, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.scenes, CAMPAIGN_EVENTS.maps, CAMPAIGN_EVENTS.media, CAMPAIGN_EVENTS.materials]
        placeEvents.forEach((event) => channel.bind(event, places))
        // Os rascunhos do Battlemaps mudam em segundo plano, e o lugar e a conferência mostram a etapa deles.
        const battlemaps = (event: { campaignId: string }) => {
            invalidate("battlemaps")(event)
            places(event)
            ready(event)
            oneShot(event)
        }
        channel.bind(CAMPAIGN_EVENTS.battlemaps, battlemaps)
        // O escudo lê a partida, avisa quando o roteiro muda e confere o que a mesa tem para cada cena.
        const playEvents = [CAMPAIGN_EVENTS.play, ...sessionEvents, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.recording, CAMPAIGN_EVENTS.recordingHistory]
        const plays = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignPlaysKey(userId, campaignId) })
        }
        playEvents.forEach((event) => channel.bind(event, plays))
        // O atlas mostra lugares do diário, cenas do plano e o que a mesa já jogou.
        const atlasEvents = [CAMPAIGN_EVENTS.atlas, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.scenes, CAMPAIGN_EVENTS.maps, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.play]
        const atlas = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignAtlasKey(userId, campaignId) })
        }
        atlasEvents.forEach((event) => channel.bind(event, atlas))
        // A rede mostra as relações do diário na ordem das sessões que o leitor conhece.
        const networkEvents = [CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.play, CAMPAIGN_EVENTS.recording, CAMPAIGN_EVENTS.recordingHistory]
        const network = invalidate("network")
        networkEvents.forEach((event) => channel.bind(event, network))
        // As divergências são refeitas de tudo o que conta a história e do que ainda vem.
        const divergenceEvents = [CAMPAIGN_EVENTS.divergences, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.analysis, CAMPAIGN_EVENTS.play, CAMPAIGN_EVENTS.sessionPrep]
        const divergences = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignDivergencesKey(userId, campaignId) })
        }
        divergenceEvents.forEach((event) => channel.bind(event, divergences))
        // As propostas dos relógios são refeitas do tempo, dos fatos, das partidas e dos arcos do plano.
        const arcEvents = [CAMPAIGN_EVENTS.arcs, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.analysis, CAMPAIGN_EVENTS.play]
        const arcs = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignArcsKey(userId, campaignId) })
        }
        arcEvents.forEach((event) => channel.bind(event, arcs))
        const reconcileEvents = [...divergenceEvents, CAMPAIGN_EVENTS.reconcile]
        const reconcile = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignReconcileKey(userId, campaignId) })
        }
        reconcileEvents.forEach((event) => channel.bind(event, reconcile))
        // A verificação e a simulação leem toda a preparação de uma vez.
        const coherenceEvents = [...new Set([...reconcileEvents, ...arcEvents, ...encounterEvents, CAMPAIGN_EVENTS.coherence, CAMPAIGN_EVENTS.rewards, CAMPAIGN_EVENTS.atlas])]
        const coherence = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignCoherenceKey(userId, campaignId) })
        }
        coherenceEvents.forEach((event) => channel.bind(event, coherence))
        // O final mostra quem está na campanha, o que foi publicado no Diário e se a última sessão já foi revisada.
        const conclusionEvents = [CAMPAIGN_EVENTS.conclusion, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.analysis, CAMPAIGN_EVENTS.play, CAMPAIGN_EVENTS.recording, CAMPAIGN_EVENTS.characters]
        const conclusion = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignConclusionKey(userId, campaignId) })
        }
        conclusionEvents.forEach((event) => channel.bind(event, conclusion))
        // A conferência junta o estado de cada recurso da sessão; os prêmios seguem o roteiro, a partida e as fichas.
        const readyEvents = [...new Set([CAMPAIGN_EVENTS.ready, ...encounterEvents, ...placeEvents, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.play])]
        const ready = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignReadyKey(userId, campaignId) })
        }
        readyEvents.forEach((event) => channel.bind(event, ready))
        // A one-shot junta o andamento de todas as etapas, dos materiais à conferência.
        const oneShotEvents = [...new Set([CAMPAIGN_EVENTS.oneShot, CAMPAIGN_EVENTS.structure, CAMPAIGN_EVENTS.chapters, ...readyEvents])]
        const oneShot = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignOneShotKey(userId, campaignId) })
        }
        oneShotEvents.forEach((event) => channel.bind(event, oneShot))
        const copies = () => void client.invalidateQueries({ queryKey: campaignCopiesKey(userId) })
        channel.bind(CAMPAIGN_EVENTS.copies, copies)
        // A comparação de durações junta as partidas de várias campanhas: qualquer uma delas pode mudá-la.
        const timingEvents = [CAMPAIGN_EVENTS.play, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.sessionPrep]
        const timing = () => void client.invalidateQueries({ queryKey: campaignTimingKey(userId) })
        timingEvents.forEach((event) => channel.bind(event, timing))
        const rewardEvents = [CAMPAIGN_EVENTS.rewards, CAMPAIGN_EVENTS.sessionPrep, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.play, CAMPAIGN_EVENTS.characters]
        const rewards = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignRewardsKey(userId, campaignId) })
        }
        rewardEvents.forEach((event) => channel.bind(event, rewards))
        // O cartão de um improviso mostra a cena, os registros e as criaturas que ele cita; o de tempo diz também se a partida já mudou.
        const improvisationEvents = [CAMPAIGN_EVENTS.improvisations, CAMPAIGN_EVENTS.sessionPrep, CAMPAIGN_EVENTS.plan, CAMPAIGN_EVENTS.journal, CAMPAIGN_EVENTS.play]
        const improvisations = ({ campaignId }: { campaignId: string }) => {
            void client.invalidateQueries({ queryKey: campaignImprovisationsKey(userId, campaignId) })
        }
        improvisationEvents.forEach((event) => channel.bind(event, improvisations))
        const received = () => {
            toast.info("Você recebeu algo novo na ficha.")
        }
        channel.bind(CAMPAIGN_EVENTS.received, received)
        overviewEvents.forEach((event) => channel.bind(event, overview))
        planEvents.forEach((event) => channel.bind(event, plan))
        events.forEach((event) => channel.bind(event, refresh))
        channel.bind(CAMPAIGN_EVENTS.revoked, lost)
        const unbindTable = bindTable(channel, client, userId)
        const recordings = (then?: (event: {campaignId:string}) => void) => {
            let latest=0
            return ({campaignId,revision}:{campaignId:string,revision:number})=>{
                if(campaignId!==id||revision<=latest)return
                latest=revision
                invalidate('recordings')({campaignId})
                then?.({campaignId})
            }
        }
        const currentRecording=recordings(),historyRecording=recordings((event)=>chronology(event,false))
        const revokeRecording = ({campaignId}:{campaignId:string})=>{
            void client.resetQueries({queryKey:['campaigns',userId,campaignId,'recordings','history']})
            // Os links de evidência da análise dependem do compartilhamento da gravação.
            void client.resetQueries({queryKey:['campaigns',userId,campaignId,'analysis']})
            chronology({campaignId},true)
            void client.resetQueries({queryKey:['campaigns',userId,campaignId,'network']})
        }
        channel.bind(CAMPAIGN_EVENTS.recording, currentRecording)
        channel.bind(CAMPAIGN_EVENTS.recordingHistory, historyRecording)
        channel.bind(CAMPAIGN_EVENTS.recordingRevoked, revokeRecording)
        const sound = (detail: unknown) => window.dispatchEvent(new CustomEvent("campaign-sound", { detail }))
        channel.bind(CAMPAIGN_EVENTS.sound, sound)
        const playback = (detail: unknown) => window.dispatchEvent(new CustomEvent("campaign-playback", { detail }))
        channel.bind(CAMPAIGN_EVENTS.playback, playback)
        // Avisos perdidos enquanto o canal esteve fora: sem campanha no detalhe, a mesa aberta relê os canais.
        const soundResync = () => {
            sound({})
            playback({})
        }
        channel.bind("pusher:subscription_succeeded", soundResync)
        const mediaEvents=[CAMPAIGN_EVENTS.media,CAMPAIGN_EVENTS.generation,CAMPAIGN_EVENTS.shared,CAMPAIGN_EVENTS.mediaRevoked,'pusher:subscription_succeeded']
        const handlers=mediaEvents.map(event=>(data?:{campaignId?:string;shareId?:string})=>{
            window.dispatchEvent(new CustomEvent('campaign-media',{detail:{...data,revoked:event===CAMPAIGN_EVENTS.mediaRevoked,shared:event===CAMPAIGN_EVENTS.shared}}))
        })
        mediaEvents.forEach((event,i)=>channel.bind(event,handlers[i]))
        return () => {
            mediaEvents.forEach((event,i)=>channel.unbind(event,handlers[i]))
            channel.unbind(CAMPAIGN_EVENTS.sound, sound)
            channel.unbind(CAMPAIGN_EVENTS.playback, playback)
            channel.unbind("pusher:subscription_succeeded", soundResync)
            unbindTable()
            channel.unbind(CAMPAIGN_EVENTS.recording, currentRecording)
            channel.unbind(CAMPAIGN_EVENTS.recordingHistory, historyRecording)
            channel.unbind(CAMPAIGN_EVENTS.recordingRevoked, revokeRecording)
            castEvents.forEach((event) => channel.unbind(event, cast))
            encounterEvents.forEach((event) => channel.unbind(event, encounters))
            playEvents.forEach((event) => channel.unbind(event, plays))
            atlasEvents.forEach((event) => channel.unbind(event, atlas))
            networkEvents.forEach((event) => channel.unbind(event, network))
            divergenceEvents.forEach((event) => channel.unbind(event, divergences))
            arcEvents.forEach((event) => channel.unbind(event, arcs))
            reconcileEvents.forEach((event) => channel.unbind(event, reconcile))
            coherenceEvents.forEach((event) => channel.unbind(event, coherence))
            conclusionEvents.forEach((event) => channel.unbind(event, conclusion))
            readyEvents.forEach((event) => channel.unbind(event, ready))
            oneShotEvents.forEach((event) => channel.unbind(event, oneShot))
            rewardEvents.forEach((event) => channel.unbind(event, rewards))
            improvisationEvents.forEach((event) => channel.unbind(event, improvisations))
            channel.unbind(CAMPAIGN_EVENTS.presentation, presentation)
            readinessEvents.forEach((event) => channel.unbind(event, readiness))
            channel.unbind(CAMPAIGN_EVENTS.received, received)
            channel.unbind(CAMPAIGN_EVENTS.battlemaps, battlemaps)
            channel.unbind(CAMPAIGN_EVENTS.copies, copies)
            timingEvents.forEach((event) => channel.unbind(event, timing))
            overviewEvents.forEach((event) => channel.unbind(event, overview))
            planEvents.forEach((event) => channel.unbind(event, plan))
            events.forEach((event) => channel.unbind(event, refresh))
            channel.unbind(CAMPAIGN_EVENTS.revoked, lost)
            channel.unbind(CAMPAIGN_EVENTS.characters, characters)
            channel.unbind(CAMPAIGN_EVENTS.maps, maps)
            channel.unbind(CAMPAIGN_EVENTS.characters, editor)
            channel.unbind(CAMPAIGN_EVENTS.npcs, npcs)
            channel.unbind(CAMPAIGN_EVENTS.pregens, pregens)
            channel.unbind(CAMPAIGN_EVENTS.pregens, editor)
            channel.unbind(CAMPAIGN_EVENTS.characters, world)
            channel.unbind(CAMPAIGN_EVENTS.npcs, world)
            channel.unbind(CAMPAIGN_EVENTS.control, control)
            channel.unbind(CAMPAIGN_EVENTS.journal, journal)
            channel.unbind(CAMPAIGN_EVENTS.analysis, published)
            channel.unbind(CAMPAIGN_EVENTS.materials, materials)
            channel.unbind(CAMPAIGN_EVENTS.structure, structure)
            historyEvents.forEach((event) => channel.unbind(event, history))
            chapterEvents.forEach((event) => channel.unbind(event, chapters))
            sessionEvents.forEach((event) => channel.unbind(event, sessions))
            placeEvents.forEach((event) => channel.unbind(event, places))
            releaseChannel(name)
        }
    }, [userId, client, revoke])
    return { revoke, revoked: !!id && revokedId === id }
}

type Presence = { version: number; online: string[]; table?: string[] } | null
export function useCampaignPresence(campaign?: Campaign, atTable = false) {
    const table = atTable && campaign ? tablePresenceChannel(campaign.id, campaign.accessVersion, campaign.me.userId) : null
    useEffect(() => {
        if (!table || !isPusherClientAvailable()) return
        acquireChannel(table)
        return () => {
            releaseChannel(table)
        }
    }, [table])
    const name = campaign ? campaignsPresenceChannel(campaign.id, campaign.accessVersion, campaign.me.userId) : null
    const [subscribed, setSubscribed] = useState<string | null>(null)
    const enabled = !!name && subscribed === name
    const presence = useQuery({
        queryKey: ["campaigns", campaign?.me.userId, campaign?.id, "presence", name],
        enabled,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<Presence>>(`/campaigns/${campaign?.id}/presence`, { signal })).data),
        refetchInterval: 3000,
        retry: false,
        gcTime: 0,
    })
    useEffect(() => {
        if (!name || !isPusherClientAvailable()) return
        const connection = getPusherClient().connection,
            channel = acquireChannel(name)
        const unavailable = () => setSubscribed(null)
        const sync = () => setSubscribed(name)
        channel.bind("pusher:subscription_succeeded", sync)
        channel.bind("pusher:subscription_error", unavailable)
        connection.bind("state_change", unavailable)
        return () => {
            channel.unbind("pusher:subscription_succeeded", sync)
            channel.unbind("pusher:subscription_error", unavailable)
            connection.unbind("state_change", unavailable)
            releaseChannel(name)
        }
    }, [name])
    return enabled && !presence.isError && presence.data && presence.data.version === campaign?.accessVersion ? presence.data : null
}
export function presenceLabel(presence: Presence, id: string) {
    if (!presence) return "Presença indisponível"
    if (presence.table?.includes(id)) return "Na mesa"
    return presence.online.includes(id) ? (presence.table ? "No lobby" : "Online") : "Offline"
}

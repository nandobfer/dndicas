"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { trackCampaignAction } from "@/lib/observability/umami"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { PlayStateDto } from "../play/dto"
import type { PlayCommand } from "../play/types"
import type { Campaign } from "../types"
import type { Place } from "../floors/schema"
import { publicationOf } from "../scenes/publish"
import type { Library } from "../scenes/schema"
import { campaignPlaysKey, holdPlay } from "./useCampaignPlay"
import type { useCampaignPlaces } from "./useCampaignPlaces"
import type { useCampaignScenes } from "./useCampaignScenes"
import { preparationOverviewKey } from "./useCampaignWorld"

/** `play`: a cena do roteiro que entra em jogo junto com o mapa, ou nenhuma das duas coisas muda. */
export interface ActivationTarget {
    sceneId: string
    play?: { id: string; command: Extract<PlayCommand, { type: "current" }> }
}
export interface ActivationFailure {
    target: ActivationTarget
    message: string
    code?: string
    /** A resposta se perdeu e o desfecho ainda não é conhecido: nada mais vai para a mesa antes de `check`. */
    unknown?: boolean
}
/** O que foi mandado e ainda não tem desfecho conhecido. */
interface Sent {
    target: ActivationTarget
    name: string
    operation: string
    wasActive: boolean
}
interface Pending {
    /** Um pedido, ou a pergunta sobre ele, a caminho. */
    sending?: ActivationTarget
    /** O pedido que ficou sem resposta. */
    lost?: Sent
}
const IDLE: Pending = {}
/**
 * O pedido pendente é da campanha, e não da tela que o mandou: voltar à lista do Escudo ou abrir Cenas cria outro gancho, que precisa
 * continuar esperando por ele. Fica junto do cliente de consultas, como o resto do que a campanha sabe da mesa.
 */
class PendingActivation {
    now = IDLE
    private readonly listeners = new Set<() => void>()
    readonly read = () => this.now
    readonly subscribe = (listener: () => void) => {
        this.listeners.add(listener)
        return () => void this.listeners.delete(listener)
    }
    set(change: Pending) {
        this.now = { ...this.now, ...change }
        for (const listener of this.listeners) listener()
    }
}
const pendings = new WeakMap<QueryClient, Map<string, PendingActivation>>()
function pendingOf(client: QueryClient, key: string) {
    const all = pendings.get(client) ?? new Map<string, PendingActivation>()
    pendings.set(client, all)
    const pending = all.get(key) ?? new PendingActivation()
    all.set(key, pending)
    return pending
}
function usePendingActivation({ id, me }: Campaign) {
    const pending = pendingOf(useQueryClient(), `${me.userId}:${id}`)
    return { pending, ...useSyncExternalStore(pending.subscribe, pending.read, () => IDLE) }
}
/** Uma ativação a caminho ou sem desfecho ainda pode trocar o mapa: pôr outra cena em jogo espera por ela. */
export function useActivationHeld(campaign: Campaign) {
    const { sending, lost } = usePendingActivation(campaign)
    return !!sending || !!lost
}
interface Question {
    /** Identifica a pergunta: a desistência reenviada continua sendo uma só. */
    id: string
    target: ActivationTarget
    name: string
    /** Mapas “Só mestre” que iriam para a mesa, e o que a tela mostrou: a confirmação só vale para isso. */
    secret: string[]
    publication: string
    error?: string
}

const unanswered = (error: unknown) => {
    const status = isAxiosError(error) ? (error.response?.status ?? 0) : 0
    return status === 0 || status === 408 || status >= 500
}

const lostText = (name: string) => `A conexão caiu, e ainda não dá para saber se “${name}” foi para a mesa. Confira antes de continuar.`

/**
 * Ativar uma cena num passo, em Cenas e no Escudo (DND-159). Só pergunta quando um mapa “Só mestre” iria para a mesa. O pedido vale na hora
 * ou não vale: nunca entra na fila que é reenviada depois. Fechar a janela não o cancela; o resultado chega por aviso. Sem resposta, o servidor
 * diz o desfecho pelo identificador do pedido, e só então a tela fala em erro ou deixa tentar de novo.
 * `shows`: a tela mostra a recusa deste pedido? Se não, ela sai por aviso.
 */
export function useActivateScene(
    campaign: Campaign,
    { list, places, onDone, shows = () => true }: { list: Pick<ReturnType<typeof useCampaignScenes>["list"], "data" | "refetch">; places: Pick<ReturnType<typeof useCampaignPlaces>, "items" | "refetch">; onDone?: () => void; shows?: (target: ActivationTarget) => boolean },
) {
    const client = useQueryClient()
    const [question, ask] = useState<Question>()
    const [failure, fail] = useState<ActivationFailure>()
    const alive = useRef(true)
    // O Escudo passa de uma cena a outra sem remontar: vale a que está na tela quando a resposta chega.
    const showing = useRef(shows)
    useEffect(() => {
        showing.current = shows
    })
    useEffect(() => {
        alive.current = true
        return () => void (alive.current = false)
    }, [])

    const { userId } = campaign.me
    const key = ["campaigns", userId, campaign.id]
    // Lido direto, e não pela última tela desenhada: um toque duplo chega antes de ela redesenhar.
    const { pending, sending, lost } = usePendingActivation(campaign)
    const waiting = () => !!pending.now.sending || !!pending.now.lost

    function going(target: ActivationTarget, library: Library, rows: readonly Place[]) {
        const scene = library.items.find((item) => item.id === target.sceneId)
        if (!scene) return null
        const place = rows.find((row) => row.floors.some((floor) => floor.sceneId === scene.id))
        return { scene, ...publicationOf(scene, place, library) }
    }
    function refused(target: ActivationTarget, message: string, code?: string) {
        if (alive.current && showing.current(target)) fail({ target, message, code })
        else toast.error(message)
    }
    function landed({ name, wasActive }: Sent) {
        ask(undefined)
        fail(undefined)
        if (!wasActive) trackCampaignAction("cena_publicada")
        toast.success(`“${name}” está na mesa.`)
        if (alive.current) onDone?.()
    }
    /** O desfecho do pedido sem resposta. Se ele não valeu, o servidor o cancela: chegar depois já não troca a mesa. */
    async function resolve(sent: Sent) {
        const { target, name, operation } = sent
        const applied = await api.post<ApiResponse<{ applied: boolean }>>(`/campaigns/${campaign.id}/scenes/settle`, undefined, { headers: { "X-Operation": operation } }).then(
            ({ data }) => unwrapApi(data).applied,
            () => null,
        )
        if (applied === null) {
            // Com a tela fechada, só o aviso ainda pode conferir o pedido.
            if (!alive.current) toast.error(lostText(name), { id: operation, duration: Infinity, action: { label: "Conferir a mesa", onClick: check } })
            return
        }
        pending.set({ lost: undefined })
        toast.dismiss(operation)
        if (applied) landed(sent)
        else refused(target, `A mesa não respondeu: “${name}” não foi para lá, e nada mudou. Tente de novo${target.play ? " pelo Escudo" : ""}.`)
    }
    /** Pergunta de novo pelo pedido que ficou sem resposta. */
    function check() {
        const { sending, lost } = pending.now
        if (lost && !sending) void run(lost.target, () => resolve(lost))
    }
    /** Um pedido por vez. Dê no que der, a tela relê o estado oficial. */
    async function run(target: ActivationTarget, work: () => Promise<unknown>) {
        pending.set({ sending: target })
        try {
            await work()
        } finally {
            pending.set({ sending: undefined })
            for (const part of ["scenes", "table", ...(target.play ? ["plays"] : [])]) void client.invalidateQueries({ queryKey: [...key, part] })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaign.id) })
        }
    }
    async function request(target: ActivationTarget, library: Library, revision: number, operation: string, seen?: { publication: string }) {
        const { sceneId, play } = target
        if (!play) {
            await api.post(`/campaigns/${campaign.id}/scenes/${sceneId}/activate`, undefined, {
                headers: { "X-Operation": operation, "If-Match": revision, "X-Table-Version": library.version, "X-Table-Selection": library.selection, ...(seen ? { "X-Publication": seen.publication, "X-Confirm-Exposure": "true" } : {}) },
            })
            return
        }
        const { command, id } = play
        const { data } = await api.post<ApiResponse<PlayStateDto>>(
            `/campaigns/${campaign.id}/plays/${id}/current`,
            { sceneId: command.sceneId, sceneRevision: command.sceneRevision, activate: { scene: { id: sceneId, revision }, tableVersion: library.version, tableSelection: library.selection, ...(seen ? { confirmed: true, publication: seen.publication } : {}) } },
            { headers: { "X-Operation": operation, "If-Match": String(command.revision) } },
        )
        await holdPlay(client, campaignPlaysKey(userId, campaign.id), id, unwrapApi(data))
    }
    function send(target: ActivationTarget, seen?: { publication: string }) {
        const library = list.data
        const now = library && going(target, library, places.items)
        if (!library || !now || waiting()) return
        fail(undefined)
        const { name, revision } = now.scene
        const sent: Sent = { target, name, operation: randomId(), wasActive: library.active?.id === target.sceneId }
        void run(target, async () => {
            try {
                await request(target, library, revision, sent.operation, seen)
                landed(sent)
            } catch (error) {
                if (unanswered(error)) {
                    ask(undefined)
                    pending.set({ lost: sent })
                    return resolve(sent)
                }
                const code = apiErrorCode(error) ?? undefined,
                    message = apiErrorMessage(error, "Não foi possível ativar a cena. Confira a mesa e tente de novo.")
                if (code === "MASTER_ONLY" || code === "PUBLICATION_CHANGED") {
                    // Algo mudou desde que a tela leu a lista: a pergunta passa a mostrar o que há agora.
                    const [fresh, rows] = await Promise.all([list.refetch(), places.refetch()])
                    const next = fresh.data && rows.data && going(target, fresh.data, rows.data)
                    if (next && next.secret.length && alive.current) return ask({ id: randomId(), target, name: next.scene.name, secret: next.secret, publication: next.stamp, error: seen && message })
                }
                ask(undefined)
                refused(target, message, code)
            }
        })
    }
    /** Um pedido sem desfecho vem antes de qualquer recusa. */
    const unsettled: ActivationFailure | undefined = lost && { target: lost.target, message: lostText(lost.name), unknown: true }
    return {
        sending,
        question,
        failure: unsettled ?? failure,
        activate(target: ActivationTarget) {
            const now = list.data && going(target, list.data, places.items)
            if (!now || waiting()) return
            fail(undefined)
            if (now.secret.length) ask({ id: randomId(), target, name: now.scene.name, secret: now.secret, publication: now.stamp })
            else send(target)
        },
        confirm: () => question && send(question.target, { publication: question.publication }),
        /** O mestre desistiu de pôr o mapa na mesa. O aviso serve só à medição: sem ele, nada muda. */
        cancel() {
            if (question && !sending) void api.post(`/campaigns/${campaign.id}/scenes/dismiss`, undefined, { headers: { "X-Operation": question.id } }).catch(() => {})
            ask(undefined)
        },
        dismiss: () => fail(undefined),
        check,
    }
}
export type SceneActivation = ReturnType<typeof useActivateScene>

"use client"

import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { trackCampaignAction } from "@/lib/observability/umami"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { PlayDto, PlayStateDto } from "../play/dto"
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
}
interface Question {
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

/**
 * Ativar uma cena num passo, em Cenas e no Escudo (DND-159). Só pergunta quando um mapa “Só mestre” iria para a mesa. O pedido vale na hora
 * ou não vale: nunca entra na fila que é reenviada depois. Fechar a janela não o cancela; o resultado chega por aviso.
 */
export function useActivateScene(
    campaign: Campaign,
    { list, places, onDone }: { list: Pick<ReturnType<typeof useCampaignScenes>["list"], "data" | "refetch">; places: Pick<ReturnType<typeof useCampaignPlaces>, "items" | "refetch">; onDone?: () => void },
) {
    const client = useQueryClient()
    const [sending, setSending] = useState<ActivationTarget>()
    const [question, ask] = useState<Question>()
    const [failure, fail] = useState<ActivationFailure>()
    /** Um toque duplo chega antes de a tela redesenhar. */
    const busy = useRef(false)
    // A mesma tentativa repetida reaproveita o identificador: a resposta pode ter se perdido depois de valer.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    const alive = useRef(true)
    useEffect(() => {
        alive.current = true
        return () => void (alive.current = false)
    }, [])

    const { userId } = campaign.me
    const key = ["campaigns", userId, campaign.id]

    function going(target: ActivationTarget, library: Library, rows: readonly Place[]) {
        const scene = library.items.find((item) => item.id === target.sceneId)
        if (!scene) return null
        const place = rows.find((row) => row.floors.some((floor) => floor.sceneId === scene.id))
        return { scene, ...publicationOf(scene, place, library) }
    }
    function refused(target: ActivationTarget, message: string, code?: string) {
        if (alive.current) fail({ target, message, code })
        else toast.error(message)
    }
    /** Sem resposta, o pedido pode ter valido: confere a mesa e a partida antes de falar em erro. */
    async function landed({ sceneId, play }: ActivationTarget): Promise<boolean | null> {
        const [library, state] = await Promise.all([
            api.get<ApiResponse<Library>>(`/campaigns/${campaign.id}/scenes`),
            play && api.get<ApiResponse<PlayDto>>(`/campaigns/${campaign.id}/plays/${play.id}`),
        ]).catch(() => [null, null] as const)
        if (!library) return null
        return unwrapApi(library.data).active?.id === sceneId && (!play || (!!state && unwrapApi(state.data).state.current.sceneId === play.command.sceneId))
    }
    async function request(target: ActivationTarget, library: Library, revision: number, operation: string, seen?: { publication: string }) {
        const { sceneId, play } = target
        if (!play) {
            await api.post(`/campaigns/${campaign.id}/scenes/${sceneId}/activate`, undefined, {
                headers: { "X-Operation": operation, "If-Match": revision, "X-Table-Version": library.version, ...(seen ? { "X-Publication": seen.publication, "X-Confirm-Exposure": "true" } : {}) },
            })
            return
        }
        const { command, id } = play
        const { data } = await api.post<ApiResponse<PlayStateDto>>(
            `/campaigns/${campaign.id}/plays/${id}/current`,
            { sceneId: command.sceneId, sceneRevision: command.sceneRevision, activate: { tableVersion: library.version, ...(seen ? { confirmed: true, publication: seen.publication } : {}) } },
            { headers: { "X-Operation": operation, "If-Match": String(command.revision) } },
        )
        await holdPlay(client, campaignPlaysKey(userId, campaign.id), id, unwrapApi(data))
    }
    async function send(target: ActivationTarget, seen?: { publication: string }) {
        const library = list.data
        const now = library && going(target, library, places.items)
        if (!library || !now || busy.current) return
        busy.current = true
        setSending(target)
        fail(undefined)
        const signature = JSON.stringify([target, now.scene.revision, library.version, seen])
        if (sent.current?.key !== signature) sent.current = { key: signature, operation: randomId() }
        const wasActive = library.active?.id === target.sceneId
        const done = () => {
            sent.current = undefined
            ask(undefined)
            if (!wasActive) trackCampaignAction("cena_publicada")
            toast.success(`“${now.scene.name}” está na mesa.`)
            if (alive.current) onDone?.()
        }
        try {
            await request(target, library, now.scene.revision, sent.current.operation, seen)
            done()
        } catch (error) {
            if (unanswered(error)) {
                const result = await landed(target)
                if (result) return done()
                ask(undefined)
                return refused(target, result === null ? "A conexão caiu antes da resposta. Confira a mesa e tente de novo." : "A mesa não respondeu, e nada mudou. Tente de novo.")
            }
            sent.current = undefined
            const code = apiErrorCode(error) ?? undefined,
                message = apiErrorMessage(error, "Não foi possível ativar a cena. Confira a mesa e tente de novo.")
            if (code === "MASTER_ONLY" || code === "PUBLICATION_CHANGED") {
                // Algo mudou desde que a tela leu a lista: a pergunta passa a mostrar o que há agora.
                const [fresh, rows] = await Promise.all([list.refetch(), places.refetch()])
                const next = fresh.data && rows.data && going(target, fresh.data, rows.data)
                if (next && next.secret.length && alive.current) return ask({ target, name: next.scene.name, secret: next.secret, publication: next.stamp, error: seen && message })
            }
            ask(undefined)
            refused(target, message, code)
        } finally {
            busy.current = false
            if (alive.current) setSending(undefined)
            for (const part of ["scenes", "table", ...(target.play ? ["plays"] : [])]) void client.invalidateQueries({ queryKey: [...key, part] })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaign.id) })
        }
    }
    return {
        sending,
        question,
        failure,
        activate(target: ActivationTarget) {
            const now = list.data && going(target, list.data, places.items)
            if (!now || busy.current) return
            fail(undefined)
            if (now.secret.length) ask({ target, name: now.scene.name, secret: now.secret, publication: now.stamp })
            else void send(target)
        },
        confirm: () => question && void send(question.target, { publication: question.publication }),
        cancel: () => ask(undefined),
        dismiss: () => fail(undefined),
    }
}
export type SceneActivation = ReturnType<typeof useActivateScene>

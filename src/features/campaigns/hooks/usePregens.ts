"use client"
import { useCallback, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryInteraction } from "@nandobfer/integracoes/telemetria/browser"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { characterOptionsOf, type CharacterOptions } from "../character-options"
import type { Campaign } from "../types"
import { campaignJournalKey } from "./useCampaignJournal"
import { useRefreshOnShow } from "./useRefreshOnShow"

export type Pregen = CharacterSheet & {
    revision: number
    available: boolean
    /** Participante que está com ele. */
    claimedBy: string | null
    /** Cópia em jogo. Só chega para o mestre e para quem a escolheu. */
    characterId?: string | null
    /** Quem lê já jogou com ele: escolher de novo devolve a própria cópia. */
    resumes?: boolean
}
type Failure = Error & { status?: number; code?: string }

export const campaignPregensKey = (userId: string, campaignId: string) => ["campaigns", userId, campaignId, "pregens"]

interface Write {
    method?: string
    body?: unknown
    revision?: number
    confirmed?: boolean
}
async function send<T>(path: string, { method = "POST", body, revision, confirmed }: Write): Promise<T> {
    const response = await fetch(`/api/campaigns/${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(revision ? { "If-Match": String(revision) } : {}),
            ...(confirmed ? { "X-Confirm-Exposure": "true" } : {}),
        },
        body: JSON.stringify(body),
    })
    const payload = await response.json()
    if (!response.ok) throw Object.assign(new Error(payload.error || "Não foi possível salvar."), { status: response.status, code: payload.code })
    return payload.data
}

/** O banco de personagens preparados: inteiro para o mestre, só os disponíveis para o jogador. */
export function usePregens(campaign: Campaign, { active = true, paused = false }: { active?: boolean; paused?: boolean } = {}) {
    const client = useQueryClient(),
        queryKey = campaignPregensKey(campaign.me.userId, campaign.id)
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => {
            try {
                return unwrapApi((await api.get<ApiResponse<Pregen[]>>(`/campaigns/${campaign.id}/pregens`, { signal })).data)
            } catch (error) {
                if (!signal.aborted && isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)) client.setQueryData(queryKey, [])
                throw error
            }
        },
        refetchInterval: active ? 15000 : false,
        refetchOnMount: active,
        gcTime: 0,
        retry: false,
    })
    useRefreshOnShow(active, () => query.refetch())
    const mutation = useMutation({
        gcTime: 0,
        mutationFn: ({ suffix = "", ...write }: Write & { suffix?: string }) => {
            if (paused || query.isError) throw new Error("Salvamento pausado. Aguarde a atualização da campanha.")
            return send<Pregen>(`${campaign.id}/pregens${suffix}`, write)
        },
        onError: (error: Failure) => {
            // Quem pede a confirmação da imagem é a tela.
            if (error.code !== "MASTER_ONLY") toast.error(error.message)
        },
        onSettled: () => client.invalidateQueries({ queryKey }),
    })
    return { query, rows: query.data ?? [], save: mutation.mutateAsync, pending: mutation.isPending }
}

/** O pedido foi respondido e não adianta repetir: a vaga, o personagem ou a opção mudaram. */
export const isClaimRefused = ({ status = 0 }: Failure) => status >= 400 && status < 500 && ![408, 429].includes(status)

export interface Claim {
    operation: string
    pregenId: string
    /** Cópia que o jogador devolve na troca. */
    replaces?: string
}

/** A escolha do jogador. A espera medida vai da confirmação até a ficha aberta: quem abre a ficha avisa por `opened`. */
export function usePregenClaim(campaign: Campaign) {
    const client = useQueryClient(),
        telemetry = useTelemetry<TelemetryOperation>(),
        waiting = useRef<TelemetryInteraction>(undefined)
    const { userId } = campaign.me
    const opened = useCallback((error?: unknown) => {
        if (error) waiting.current?.error(error)
        else waiting.current?.ok()
        waiting.current = undefined
    }, [])
    const mutation = useMutation<CharacterSheet, Failure, Claim>({
        gcTime: 0,
        mutationFn: (body) => {
            waiting.current = telemetry.start("campaigns.pregen.claim")
            return send(`${campaign.id}/characters`, { body })
        },
        onError: opened,
        // A resposta só chega à tela com as listas em dia: no conflito, a pessoa já vê quem continua livre.
        onSettled: () => {
            void client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaign.id) })
            return Promise.all([
                client.invalidateQueries({ queryKey: campaignPregensKey(userId, campaign.id) }),
                client.invalidateQueries({ queryKey: ["campaigns", userId, campaign.id, "characters"] }),
                client.invalidateQueries({ queryKey: ["campaigns", userId, campaign.id], exact: true }),
            ])
        },
    })
    return { claim: mutation.mutateAsync, pending: mutation.isPending, opened }
}

/** O que os jogadores podem fazer com personagens. Cada mudança vale na hora e volta atrás se não for salva. */
export function useCharacterOptions(campaign: Campaign) {
    const client = useQueryClient(),
        queryKey = ["campaigns", campaign.me.userId, campaign.id]
    const mutation = useMutation({
        gcTime: 0,
        mutationFn: async (change: Partial<CharacterOptions>) => unwrapApi((await api.patch<ApiResponse<unknown>>(`/campaigns/${campaign.id}`, { characterOptions: change })).data),
        onMutate: async (change) => {
            await client.cancelQueries({ queryKey, exact: true })
            const before = client.getQueryData<Campaign>(queryKey)
            if (before) client.setQueryData<Campaign>(queryKey, { ...before, characterOptions: { ...characterOptionsOf(before.characterOptions), ...change } })
            return before
        },
        onError: (error, _change, before) => {
            if (before) client.setQueryData(queryKey, before)
            toast.error(apiErrorMessage(error))
        },
        onSettled: () => client.invalidateQueries({ queryKey, exact: true }),
    })
    return { options: characterOptionsOf(campaign.characterOptions), change: mutation.mutate, pending: mutation.isPending }
}

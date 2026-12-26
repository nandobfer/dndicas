"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { z } from "zod"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { timingApplySchema, type TimingApplyInput } from "../timing/schema"
import type { TimingAppliedDto, TimingDto, TimingSummaryDto } from "../timing/types"

/** Duração real das execuções de uma aventura (DND-180), só do mestre. */
type UserId = string | null | undefined
export const campaignTimingKey = (userId: UserId) => ["campaigns", userId, "adventures", "timing"] as const
const path = (campaignId: string) => `/campaigns/adventures/timing/${campaignId}`

export function useTimingSummary(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignTimingKey(userId), campaignId, "summary"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<TimingSummaryDto>>(`${path(campaignId)}/summary`, { signal })).data),
        enabled: !!userId,
        retry: false,
    })
}

/** Lida ao abrir. Só a primeira leitura se identifica: as que a tela faz sozinha não são outra abertura. */
export function useTiming(campaignId: string) {
    const { userId } = useAuth()
    const opening = useRef({ campaignId, operation: randomId(), done: false })
    return useQuery({
        queryKey: [...campaignTimingKey(userId), campaignId, "full"],
        queryFn: async ({ signal }) => {
            if (opening.current.campaignId !== campaignId) opening.current = { campaignId, operation: randomId(), done: false }
            const { operation, done } = opening.current
            const timing = unwrapApi((await api.get<ApiResponse<TimingDto>>(path(campaignId), { signal, ...(done ? {} : { headers: { "X-Operation": operation } }) })).data)
            opening.current.done = true
            return timing
        },
        enabled: !!userId,
        gcTime: 0,
        retry: false,
    })
}

/** Um pedido de aplicação com o identificador dele: repeti-lo igual nunca aplica de novo. */
const requested = z.object({ operation: z.string(), body: timingApplySchema })
export type TimingRequest = z.infer<typeof requested>
export const timingRequest = (body: TimingApplyInput): TimingRequest => ({ operation: randomId(), body })

export function useApplyTiming(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ body, operation }: TimingRequest) => unwrapApi((await api.post<ApiResponse<TimingAppliedDto>>(`${path(campaignId)}/apply`, body, { headers: { "X-Operation": operation } })).data),
        onSettled: () => Promise.all([client.invalidateQueries({ queryKey: campaignTimingKey(userId) }), client.invalidateQueries({ queryKey: ["campaigns", userId, campaignId] })]),
    })
    return {
        busy: isPending,
        /** Quantas cenas mudaram, ou por que nenhuma mudou. `unknown`: sem uma resposta do servidor, não se sabe se gravou. */
        apply: async (request: TimingRequest): Promise<{ applied: number } | { unknown: true } | { error: string; conflict: boolean }> => {
            try {
                return await mutateAsync(request)
            } catch (error) {
                const status = isAxiosError(error) ? error.response?.status : undefined
                if (!status || status >= 500) return { unknown: true }
                return { error: apiErrorMessage(error, "Não foi possível aplicar. Nada mudou; tente de novo."), conflict: /CONFLICT|PLAN_LIVED|NOT_FOUND/.test(apiErrorCode(error) ?? "") }
            }
        },
    }
}

const stored = z.object({ without: z.array(z.string()), picks: z.record(z.string(), z.boolean()), minutes: z.record(z.string(), z.number()), /** O pedido enviado e ainda sem desfecho conhecido. */ pending: requested.optional() })
export type TimingDraft = z.infer<typeof stored>
const EMPTY: TimingDraft = { without: [], picks: {}, minutes: {} }

/** As escolhas ainda não aplicadas, na aba do navegador: fechar a janela, um erro ou um conflito não as apaga. */
export function useTimingDraft(campaignId: string) {
    const { userId } = useAuth()
    const key = `duracoes:${userId}:${campaignId}`
    const [draft, change] = useState<TimingDraft>(() => {
        try {
            return stored.parse(JSON.parse(window.sessionStorage.getItem(key) ?? ""))
        } catch {
            return EMPTY
        }
    })
    useEffect(() => {
        try {
            if (draft === EMPTY) window.sessionStorage.removeItem(key)
            else window.sessionStorage.setItem(key, JSON.stringify(draft))
        } catch {
            /* Sem armazenamento, as escolhas só não sobrevivem a fechar a janela. */
        }
    }, [key, draft])
    return {
        draft,
        include: useCallback((run: string, on: boolean) => change((now) => ({ ...now, without: on ? now.without.filter((row) => row !== run) : [...new Set([...now.without, run])] })), []),
        pick: useCallback((scene: string, on: boolean) => change((now) => ({ ...now, picks: { ...now.picks, [scene]: on } })), []),
        setMinutes: useCallback((scene: string, minutes: number) => change((now) => ({ ...now, minutes: { ...now.minutes, [scene]: minutes } })), []),
        /** Guardado antes de enviar e tirado quando o desfecho chega: nem a releitura nem recarregar a página o perdem. */
        hold: useCallback((pending: TimingRequest | undefined) => change((now) => ({ ...now, pending })), []),
        /** Apaga já: a janela costuma fechar junto, antes de o efeito acima rodar. */
        clear: useCallback(() => {
            try {
                window.sessionStorage.removeItem(key)
            } catch {
                /* Sem armazenamento, não há o que apagar. */
            }
            change(EMPTY)
        }, [key]),
    }
}

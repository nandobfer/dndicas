"use client"

import { useEffect, useRef } from "react"
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { COPY_LIMITS, type CopyVersion } from "../adventures/constants"
import type { CopyRequest, CopyRetry, ExpectedParty } from "../adventures/schema"
import type { CopyContentDto, CopyDto, CopyFilesDto, CopyPreviewDto, CopySourceDto, PendingTextsDto, PartyDto, PartyEncounterDto } from "../adventures/types"
import type { EncounterDto } from "../encounters/dto"
import type { EncounterCommand } from "../encounters/schema"
import { campaignEncountersKey } from "./useCampaignEncounters"

/** Biblioteca de aventuras (DND-146), só do mestre. */
const root = "/campaigns/adventures"
const REFRESH_MS = 3000
type UserId = string | null | undefined
export const campaignCopiesKey = (userId: UserId) => ["campaigns", userId, "adventures", "copies"] as const
const partyKey = (userId: UserId, campaignId: string) => ["campaigns", userId, campaignId, "encounters", "party"] as const

async function read<T>(path: string, signal: AbortSignal, params?: Record<string, unknown>) {
    return unwrapApi((await api.get<ApiResponse<T>>(`${root}/${path}`, { signal, params })).data)
}
async function post<T>(path: string, body: unknown = {}, headers?: Record<string, string>) {
    return unwrapApi((await api.post<ApiResponse<T>>(`${root}/${path}`, body, headers ? { headers } : undefined)).data)
}

/** Cópias andando, paradas e as que acabaram há pouco. Com algo andando, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCopies(enabled = true) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const running = useRef<ReadonlySet<string>>(new Set())
    const query = useQuery({
        queryKey: campaignCopiesKey(userId),
        queryFn: ({ signal }) => read<CopyDto[]>("copies", signal),
        enabled: enabled && !!userId,
        retry: false,
        refetchInterval: ({ state: { data } }) => (data?.some((copy) => copy.state === "running") ? REFRESH_MS : false),
    })
    const { data } = query
    useEffect(() => {
        if (!data) return
        const done = data.filter((copy) => copy.state === "ready" && running.current.has(copy.id))
        running.current = new Set(data.filter((copy) => copy.state === "running").map((copy) => copy.id))
        if (!done.length) return
        // O destino ganhou conteúdo: a lista e a preparação dele precisam ser relidas.
        void client.invalidateQueries({ queryKey: ["campaigns", userId, "list"] })
        for (const { target } of done) if (target.kind === "existing") void client.invalidateQueries({ queryKey: ["campaigns", userId, target.id] })
    }, [data, client, userId])
    return query
}

export function useCopySources(enabled = true) {
    const { userId } = useAuth()
    return useQuery({ queryKey: ["campaigns", userId, "adventures", "sources"], queryFn: ({ signal }) => read<CopySourceDto[]>("sources", signal), enabled, retry: false })
}
export function useCopyContent(sourceId: string | null, version: CopyVersion) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: ["campaigns", userId, "adventures", "content", sourceId, version],
        queryFn: ({ signal }) => read<CopyContentDto>(`sources/${sourceId}`, signal, { version }),
        enabled: !!sourceId,
        retry: false,
    })
}
/** O que aconteceria com esta escolha. Nada é gravado. */
export function useCopyPreview(request: CopyRequest | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: ["campaigns", userId, "adventures", "preview", request],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<CopyPreviewDto>>(`${root}/preview`, request, { signal })).data),
        enabled: !!request,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

/** Os arquivos desta escolha que não existem mais. À parte da prévia, que não espera o armazenamento. */
export function useCopyFiles(request: CopyRequest | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: ["campaigns", userId, "adventures", "files", request],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<CopyFilesDto>>(`${root}/files`, request, { signal })).data),
        enabled: !!request,
        staleTime: 5 * 60_000,
        retry: false,
    })
}

/** Os textos que pararam uma cópia. Parar de novo é outra lista. */
export function useCopyTexts({ id, updatedAt }: Pick<CopyDto, "id" | "updatedAt">) {
    const { userId } = useAuth()
    return useQuery({ queryKey: ["campaigns", userId, "adventures", "texts", id, updatedAt], queryFn: ({ signal }) => read<PendingTextsDto>(`copies/${id}/texts`, signal), retry: false })
}

export function useCopyActions() {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignCopiesKey(userId)
    // Repetir o pedido que ficou sem resposta não começa outra cópia.
    const last = useRef({ signature: "", operation: "" })
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: ({ path, body, operation }: { path: string; body?: unknown; operation?: string }) => post<CopyDto>(path, body, operation ? { "X-Operation": operation } : undefined),
        onSuccess: async (copy) => {
            await client.cancelQueries({ queryKey: key })
            client.setQueryData<CopyDto[]>(key, (rows = []) => (rows.some((row) => row.id === copy.id) ? rows.map((row) => (row.id === copy.id ? copy : row)) : [copy, ...rows]).filter((row) => row.state !== "canceled"))
        },
        onSettled: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (path: string, body?: unknown, operation?: string) => {
        try {
            const copy = await mutateAsync({ path, body, operation })
            last.current.signature = ""
            return copy
        } catch (error) {
            if (apiErrorCode(error)) last.current.signature = ""
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return null
        }
    }
    return {
        busy: isPending,
        start: (request: CopyRequest) => {
            const signature = JSON.stringify(request)
            if (last.current.signature !== signature) last.current = { signature, operation: randomId() }
            return send("copies", request, last.current.operation)
        },
        /** Para a que está andando ou dispensa a que falhou. */
        cancel: (id: string) => send(`copies/${id}/cancel`),
        /** `accepted`: segue sem estes arquivos. `review`: decisões sobre os textos que a pararam. */
        retry: (id: string, decided?: Partial<CopyRetry>) => send(`copies/${id}/retry`, decided),
    }
}
export type CopyActions = ReturnType<typeof useCopyActions>

/** `refreshMs`: relê sozinha, para a tela que fica aberta enquanto o grupo muda. */
export function useParty(campaignId: string, refreshMs?: number) {
    const { userId } = useAuth()
    return useInfiniteQuery({
        queryKey: partyKey(userId, campaignId),
        queryFn: ({ signal, pageParam }) => read<PartyDto>(`party/${campaignId}`, signal, { skip: pageParam }),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => (pages.length * COPY_LIMITS.encounters < last.total ? pages.length * COPY_LIMITS.encounters : undefined),
        refetchInterval: refreshMs,
        retry: false,
    })
}
export function usePartyActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: (run: () => Promise<unknown>) => run(),
        // A conta de cada encontro muda junto com o grupo.
        onSettled: () => client.invalidateQueries({ queryKey: campaignEncountersKey(userId, campaignId) }),
    })
    const told = async (run: () => Promise<unknown>) => {
        try {
            await mutateAsync(run)
            return true
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível salvar. Tente de novo."))
            return false
        }
    }
    return {
        busy: isPending,
        save: (party: ExpectedParty | null) => told(async () => unwrapApi((await api.put<ApiResponse<PartyDto>>(`${root}/party/${campaignId}`, { party })).data)),
        /** O mesmo ajuste que o encontro oferece, com a revisão que o mestre viu. */
        apply: ({ sessionId, blockId, revision, goal, suggestion }: PartyEncounterDto) =>
            told(async () => {
                if (!suggestion) return
                const command: EncounterCommand = { type: "adjust", target: goal, keys: suggestion.keys, out: suggestion.kind === "out" }
                unwrapApi((await api.post<ApiResponse<EncounterDto>>(`/campaigns/${campaignId}/encounters/${sessionId}/${blockId}/edit`, command, { headers: { "If-Match": String(revision) } })).data)
            }),
    }
}

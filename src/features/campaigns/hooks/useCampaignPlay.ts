"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { PlayDto, PlayScriptDto, PlaysDto, PlayStateDto } from "../play/dto"
import { EMPTY_QUEUE, enqueue, readQueue, refuse, settle, type Pending, type PlayQueue } from "../play/queue"
import type { PlayCommand } from "../play/types"
import { useUpdateHold } from "@/features/desktop/update-activity"

/** Partidas do Escudo do Mestre (DND-131), só do mestre. `campaigns.play.changed`, o roteiro e a mesa invalidam a chave inteira. */
export const campaignPlaysKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "plays"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/plays`

function usePlaysQuery<T>(campaignId: string, name: string, path: string, enabled: boolean) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignPlaysKey(userId, campaignId), name],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<T>>(pathOf(campaignId) + path, { signal })).data),
        enabled,
        retry: false,
        refetchOnReconnect: "always",
    })
}
export const usePlays = (campaignId: string, enabled = true) => usePlaysQuery<PlaysDto>(campaignId, "list", "", enabled)
export const usePlay = (campaignId: string, id: string | null) => usePlaysQuery<PlayDto>(campaignId, `play:${id}`, `/${id}`, id !== null)
/** Quanto o relógio do servidor está à frente do daqui, em ms, pela última resposta. */
export const clockOffset = ({ data, dataUpdatedAt }: Pick<ReturnType<typeof usePlay>, "data" | "dataUpdatedAt">) => (data ? data.now - dataUpdatedAt : 0)
/** O roteiro como está agora, para consultar sem partida. */
export const usePlayScript = (campaignId: string, sessionId: string | null) => usePlaysQuery<PlayScriptDto>(campaignId, `script:${sessionId}`, `/script?session=${sessionId}`, sessionId !== null)

function requestOf(command: PlayCommand): { method: string; path: string; data?: unknown; revision?: number } {
    switch (command.type) {
        case "current":
            return { method: "POST", path: "/current", data: { sceneId: command.sceneId, sceneRevision: command.sceneRevision }, revision: command.revision }
        case "scene":
            return { method: "POST", path: `/scenes/${command.sceneId}`, data: { mark: command.mark, currentRevision: command.currentRevision }, revision: command.revision }
        case "clue":
            return { method: "POST", path: `/clues/${command.blockId}`, data: { found: command.found, sceneId: command.sceneId }, revision: command.revision }
        case "note-add":
            return { method: "POST", path: "/notes", data: { id: command.id, kind: command.kind, text: command.text, sceneId: command.sceneId } }
        case "note-edit":
            return { method: "PATCH", path: `/notes/${command.id}`, data: { kind: command.kind, text: command.text }, revision: command.revision }
        case "note-remove":
            return { method: "DELETE", path: `/notes/${command.id}`, revision: command.revision }
        case "pace-clock":
            return { method: "POST", path: "/pace/clock", data: { paused: command.paused }, revision: command.revision }
        case "pace-set":
            return { method: "POST", path: "/pace/settings", data: command.settings, revision: command.revision }
        case "pace-dismiss":
            return { method: "POST", path: "/pace/dismiss", data: { key: command.key, ...(command.offered && { offered: command.offered }) } }
    }
}

/** Sem resposta, sessão vencida ou servidor indisponível: vale tentar de novo. O resto é uma recusa. */
export function temporary(error: unknown) {
    const status = isAxiosError(error) ? (error.response?.status ?? 0) : 0
    return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500
}
const RETRY_MS = 5000
const store = {
    read: (key: string) => {
        try {
            return readQueue(sessionStorage.getItem(key))
        } catch {
            return EMPTY_QUEUE
        }
    },
    write: (key: string, queue: PlayQueue) => {
        try {
            if (queue.pending.length || queue.refused.length) sessionStorage.setItem(key, JSON.stringify(queue))
            else sessionStorage.removeItem(key)
        } catch {
            // Sem armazenamento, a fila continua valendo enquanto a mesa estiver aberta.
        }
    },
}

/** Guarda a resposta de um comando na partida aberta. */
export const holdPlay = async (client: QueryClient, key: readonly unknown[], id: string, answer: PlayStateDto) => {
    // Uma leitura feita antes do comando não pode chegar depois e trazer o estado velho: é cancelada e refeita.
    const queryKey = [...key, `play:${id}`]
    const reading = client.isFetching({ queryKey }) > 0
    await client.cancelQueries({ queryKey })
    // A resposta atrasada também não passa por cima do que uma leitura mais nova já trouxe. Sem valor novo, a leitura guarda a hora em que chegou.
    client.setQueryData<PlayDto>(queryKey, (now) => (now && answer.revision > now.revision ? { ...now, ...answer } : undefined))
    if (reading) void client.invalidateQueries({ queryKey })
}

/**
 * Envia, um por vez e na ordem, o que o mestre marcou e anotou. Fica na mesa, fora da janela: fechar o escudo não para o envio, e
 * recarregar a página retoma de onde estava. Ações que mudam a mesa não passam por aqui.
 */
export function usePlayQueue(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const name = `campaigns:play-queue:${userId}:${campaignId}`
    const [{ of, queue }, set] = useState(() => ({ of: name, queue: store.read(name) }))
    const [waiting, wait] = useState(false)
    const [attempt, again] = useState(0)
    if (of !== name) set({ of: name, queue: store.read(name) })
    const update = useCallback((change: (queue: PlayQueue) => PlayQueue) => set((now) => ({ of: now.of, queue: change(now.queue) })), [])
    useEffect(() => {
        if (of === name) store.write(name, queue)
    }, [of, name, queue])

    const head = queue.pending[0]
    const latest = useRef(head)
    useEffect(() => {
        latest.current = head
    })
    const operation = head?.operation
    useEffect(() => {
        const item = latest.current
        if (!item || !userId) return
        let alive = true
        let timer: ReturnType<typeof setTimeout> | undefined
        const key = campaignPlaysKey(userId, campaignId)
        const { method, path, data, revision } = requestOf(item.command)
        api.request<ApiResponse<PlayStateDto>>({ method, url: `${pathOf(campaignId)}/${item.playId}${path}`, data, headers: { "X-Operation": item.operation, "X-Operation-Age": String(Math.max(0, Date.now() - item.at)), ...(revision === undefined ? {} : { "If-Match": String(revision) }) } })
            .then(async (response) => {
                await holdPlay(client, key, item.playId, unwrapApi(response.data))
                if (!alive) return
                wait(false)
                update((now) => settle(now, item.operation))
                // Uma anotação pode citar um registro que a tela ainda não conhece.
                if ("text" in item.command) void client.invalidateQueries({ queryKey: [...key, `play:${item.playId}`] })
            })
            .catch((error: unknown) => {
                if (!alive) return
                if (temporary(error)) {
                    wait(true)
                    timer = setTimeout(() => again((count) => count + 1), RETRY_MS)
                    return
                }
                wait(false)
                update((now) => refuse(now, item.operation, apiErrorMessage(error, "Não foi possível salvar.")))
                void client.invalidateQueries({ queryKey: key })
            })
        return () => {
            alive = false
            clearTimeout(timer)
        }
    }, [operation, attempt, campaignId, userId, client, update])
    useEffect(() => {
        if (!waiting) return
        const retry = () => again((count) => count + 1)
        window.addEventListener("online", retry)
        return () => window.removeEventListener("online", retry)
    }, [waiting])
    const unsaved = queue.pending.length + queue.refused.length > 0
    useUpdateHold("play-queue", unsaved)
    useEffect(() => {
        if (!unsaved) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        window.addEventListener("beforeunload", warn)
        return () => window.removeEventListener("beforeunload", warn)
    }, [unsaved])

    return {
        queue,
        waiting: waiting && queue.pending.length > 0,
        add: useCallback((playId: string, command: PlayCommand) => update((now) => enqueue(now, { operation: randomId(), playId, at: Date.now(), command } satisfies Pending)), [update]),
        discard: useCallback((operation: string) => update((now) => settle(now, operation)), [update]),
        retry: useCallback(() => again((count) => count + 1), []),
    }
}
export type PlayQueueControl = ReturnType<typeof usePlayQueue>

type Action = { type: "start"; sessionId: string } | { type: "script"; id: string } | { type: "link" | "unlink"; id: string; recordingId: string }
const requestFor = (action: Action) =>
    action.type === "start"
        ? { method: "POST", path: "", data: { sessionId: action.sessionId } }
        : action.type === "link" || action.type === "unlink"
          ? { method: action.type === "link" ? "POST" : "DELETE", path: `/${action.id}/recordings/${action.recordingId}` }
          : { method: "POST", path: `/${action.id}/${action.type}` }

/** Começar, trocar de roteiro e vincular gravação: na hora ou não acontecem, nunca ficam para depois. */
export function usePlayActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignPlaysKey(userId, campaignId)
    // A mesma tentativa repetida reaproveita o identificador: a resposta pode ter se perdido depois de valer.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async (action: Action) => {
            const signature = JSON.stringify(action)
            if (sent.current?.key !== signature) sent.current = { key: signature, operation: randomId() }
            const { method, path, data } = requestFor(action) as { method: string; path: string; data?: unknown }
            return unwrapApi((await api.request<ApiResponse<PlayDto>>({ method, url: pathOf(campaignId) + path, data, headers: { "X-Operation": sent.current.operation } })).data)
        },
        onSuccess: (dto) => {
            sent.current = undefined
            client.setQueryData<PlayDto>([...key, `play:${dto.play.id}`], (now) => (now && now.revision > dto.revision ? undefined : dto))
        },
        onError: (error) => {
            if (!temporary(error)) sent.current = undefined
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
        },
        onSettled: () => client.invalidateQueries({ queryKey: key }),
    })
    return { busy: isPending, run: (action: Action): Promise<PlayDto | null> => mutateAsync(action).catch(() => null) }
}
export type PlayActions = ReturnType<typeof usePlayActions>

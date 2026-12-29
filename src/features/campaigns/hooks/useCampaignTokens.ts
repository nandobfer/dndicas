import { useCallback, useMemo, useReducer } from "react"
import { isAxiosError } from "axios"
import { CONFIRM_WITHIN } from "../table/realtime/errors"
import { moveOutcome } from "../table/realtime/outcome"
import { useMeasureEngine } from "./useTableEngine"
import { UnconfirmedOperation, useRoom } from "../table/realtime/session"
import { PendingMoves } from "../table/realtime/pending"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, unwrapApi, apiErrorMessage } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Board, Command } from "../tokens/schema"
import { isTransformEdit, latestBoard, pendingBoard } from "../tokens/reconciliation"
import type { Campaign } from "../types"
import { denied } from "./useCampaignTable"
import { MoveBlocked, isMoveBlockedResponse } from "../barriers/blocked"
import { useTokenRealtime } from "./useTokenRealtime"
import type { TableSession } from "../table/realtime/session"

// A revisão do ACK é a do participante alterado, não a revisão global da coleção.
function confirmedBoard(room: TableSession, cmd: { targets: { id: string }[] }, revision: number) {
    return new Promise<Board>((resolve, reject) => {
        const check = () => {
            const board = room.client.getQueryData<Board>(room.key)
            if (
                !board ||
                cmd.targets.some((ref) => {
                    const t = board.items.find((i) => i.id === ref.id)
                    return t ? t.revision < revision : (board.sequence ?? 0) < revision
                })
            )
                return
            clearTimeout(timer)
            unsubscribe()
            resolve(board)
        }
        const unsubscribe = room.client.getQueryCache().subscribe(check)
        const timer = setTimeout(() => {
            unsubscribe()
            room.provider?.configuration.websocketProvider.disconnect()
            reject(new UnconfirmedOperation("Confirmação da mesa pendente."))
        }, CONFIRM_WITHIN)
        check()
    })
}
/** O mapa volta ao quadro oficial e a seleção fica: a mensagem diz o que conferir antes de repetir. */
function visibilityError(e: unknown) {
    if (e instanceof UnconfirmedOperation) return "Sem confirmação da mesa. Confira quem está visível antes de tentar de novo."
    if (isAxiosError(e) && e.response?.status !== 409) return apiErrorMessage(e, "Não foi possível mudar a visibilidade. Tente de novo.")
    // A sala recusa sem dizer o motivo.
    return "Nada foi alterado: os tokens ou o grupo podem ter mudado. Confira o estado atual e tente de novo."
}
export function useCampaignTokens(
    c: Campaign,
    sceneId: string,
    draft: boolean,
    publication: number,
    paused: boolean,
    saved?: (from: number, to: number) => void,
    /** Versão da mesa quando o editor de Cenas está com uma cena que está na mesa: a leitura continua sendo a dele, e o que ele salva vale na hora. */
    live?: number,
) {
    const section = draft ? `scenes/${sceneId}` : "table",
        url = `/campaigns/${c.id}/${section}/tokens`,
        onTable = !draft || live !== undefined,
        client = useQueryClient(),
        user = c.me.userId,
        id = c.id
    const key = ["campaigns", user, id, "tokens", section, sceneId, publication, ...(draft && onTable ? ["live"] : [])]
    const connected = useRoom(),
        room = draft ? null : connected,
        [, changed] = useReducer((n) => n + 1, 0),
        settle = useMeasureEngine()?.movementUsage.settle
    const refresh = useCallback(() => {
        void client.invalidateQueries({ queryKey: ["campaigns", user, id, "tokens"] })
    }, [client, user, id])
    const queue = useMemo(
        () =>
            room
                ? new PendingMoves(
                      (cmd, operation) => room.command("tokens", cmd, operation),
                      changed,
                      (error, cmd) => {
                          // A parede é o bloqueio normal da mesa: só volta à posição oficial, sem aviso.
                          if (cmd.action === "edit") toast.error("Não foi possível aplicar a alteração. Confira a mesa.")
                          else if (error instanceof UnconfirmedOperation) toast.error("Sem confirmação da mesa. Confira a posição dos tokens antes de mover de novo.")
                          else if (!(error instanceof MoveBlocked)) toast.error("Movimento bloqueado. Confira o caminho e tente novamente.")
                          refresh()
                      },
                      (cmd, revision) => confirmedBoard(room, cmd, revision),
                      settle,
                  )
                : null,
        [room, refresh, settle],
    )
    const read = async (signal: AbortSignal) =>
        unwrapApi((await api.get<ApiResponse<Board>>(url, { signal, headers: draft ? undefined : { "X-Scene": sceneId } })).data)
    const query = useQuery({
        queryKey: key,
        enabled: !room?.ready,
        queryFn: ({ signal }) => read(signal),
        gcTime: 0,
        refetchInterval: room?.ready ? false : 15000,
        refetchOnReconnect: "always",
        refetchOnWindowFocus: "always",
        retry: false,
        structuralSharing: (a, b) => latestBoard(a as Board | undefined, b as Board),
    })
    const outdated = !!query.data && query.data.version !== publication
    const data = denied(query.error) || outdated ? undefined : query.data
    const version = publication
    const realtime = useTokenRealtime(c, sceneId, version, draft, refresh)
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async (cmd: Command) => {
            if (room && !draft) {
                const before = room.client.getQueryData<Board>(room.key)
                const result = await room.command("tokens", cmd, randomId())
                if (cmd.action === "visibility") {
                    // Segura a projeção local até o quadro oficial chegar; só quem muda de estado recebe revisão nova.
                    const targets = cmd.targets.filter((ref) => before?.items.some((t) => t.id === ref.id && t.hidden !== cmd.hidden))
                    await confirmedBoard(room, { targets }, result.revision).catch(refresh)
                }
                if (!result.synced) toast.warning("Salvo. A sincronização da mesa pode demorar.")
                return
            }
            const result = unwrapApi(
                (
                    await api.post<ApiResponse<{ synced: boolean; sceneRevision?: number }>>(`/campaigns/${c.id}/${onTable ? "table" : section}/tokens/commands`, cmd, {
                        headers: {
                            "X-Operation": randomId(),
                            "If-Match": live ?? version,
                            ...(onTable ? { "X-Access-Version": c.accessVersion, "X-Scene": sceneId } : {}),
                        },
                    })
                ).data,
            )
            if (result.sceneRevision) saved?.(version, result.sceneRevision)
            if (!result.synced) toast.warning("Salvo. A sincronização da mesa pode demorar.")
        },
        onSuccess: (_, cmd) => settle?.(cmd, "confirmed"),
        onError: (e, cmd) => {
            settle?.(cmd, moveOutcome(e))
            if (e instanceof MoveBlocked || isMoveBlockedResponse(e)) return
            if (cmd.action === "visibility") {
                toast.error(visibilityError(e))
                return
            }
            toast.error(apiErrorMessage(e, "Não foi possível aplicar a alteração. Confira a mesa."))
        },
        onSettled: async (_, error, cmd) => {
            if (room?.ready && !draft && !error) return
            // Com a sala conectada a consulta fica desligada, e invalidar não busca nada: a recusa relê o quadro aqui.
            // Em "Ver como", ou a caminho dele, o cache é do jogador; na volta a sala manda ao mestre um quadro completo.
            if (room?.ready && !room.observing && !room.switching && cmd.action === "visibility") {
                const { presentation } = room,
                    current = () => room.ready && room.presentation === presentation
                await read(AbortSignal.timeout(CONFIRM_WITHIN)).then(
                    (fresh) => current() && client.setQueryData<Board>(key, fresh),
                    // Sem a leitura, o quadro pode ser o mesmo que a sala recusou: só libera depois de uma nova admissão.
                    () => current() && room.resync(),
                )
            }
            if (!draft) await client.invalidateQueries({ queryKey: ["campaigns", user, id, "drawings", "table"] })
            await client.invalidateQueries({ queryKey: draft && onTable ? ["campaigns", user, id, "tokens"] : key })
            if (draft) await client.invalidateQueries({ queryKey: ["campaigns", user, id, "scenes"] })
        },
    })
    const blocked = paused || room?.ready === false || !data || query.isError || mutation.isPending
    const projected = pendingBoard(queue ? queue.project(data) : data, mutation.isPending ? mutation.variables : undefined)
    return {
        data: projected,
        /** Quadro oficial, sem os movimentos ainda não confirmados. */
        board: query.data,
        realtime,
        blocked,
        saving: mutation.isPending,
        moving: !!queue?.entries.length,
        outdated,
        error: query.isError,
        commit: (cmd: Command, destination?: Board["items"][number]["position"]) => {
            if (blocked) return settle?.(cmd, "cancelled")
            if (onTable && (cmd.action === "undo" || cmd.action === "redo")) cmd = { ...cmd, stamp: data?.barriers?.stamp }
            if (queue && (cmd.action === "move" || isTransformEdit(cmd))) queue.push(cmd, destination, projected)
            else if (!queue?.entries.length) mutation.mutate(cmd)
            else settle?.(cmd, "cancelled")
        },
    }
}

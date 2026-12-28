import { useCallback, useEffect, useRef, useState } from "react"
import { isAxiosError } from "axios"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import type { Command, Drawing } from "../drawings/schema"
import { denied } from "./useCampaignTable"
import { useRoom } from "../table/realtime/session"

export type DrawingBoard = {
    sequence?: number
    version: number
    revision: number
    items: Drawing[]
}
export type DrawingResult = {
    created?: import("../table/editor/schema").Ref[]
    revision: number
    synced: boolean
    item?: Drawing
}
/** Um pedido e tudo que ele congelou ao soltar o traço: identificador, autoria e encerramento da prévia. */
type Pending = {
    cmd: Command
    operation: string
    tempId?: string
    finish?: { session: string; sequence: number }
}
const latestDrawings = (prev: DrawingBoard | undefined, next: DrawingBoard) =>
    prev &&
    prev.version === next.version &&
    (prev.revision > next.revision || (prev.revision === next.revision && (prev.sequence ?? 0) > (next.sequence ?? 0)))
        ? prev
        : next

function applyBoard(board: DrawingBoard, cmd: Command, memberId: string, tempId?: string, result?: DrawingResult): DrawingBoard {
    let items = board.items
    if (cmd.action === "create") {
        const item = result?.item
        if (item) items = tempId ? items.map((d) => (d.id === tempId ? item : d)) : [...items.filter((d) => d.id !== item.id), item]
        else if (tempId)
            items = [
                ...items,
                {
                    id: tempId,
                    author: memberId,
                    revision: board.revision + 1,
                    shape: cmd.shape,
                },
            ]
    } else if (cmd.action === "edit") {
        items = items.map((d) => (d.id === cmd.id ? (result?.item ?? { ...d, shape: cmd.shape }) : d))
    } else if (cmd.action === "delete") {
        items = items.filter((d) => d.id !== cmd.id)
    } else {
        items = cmd.all ? [] : items.filter((d) => d.author !== memberId)
    }
    return {
        version: board.version,
        revision: result?.revision ?? board.revision + 1,
        items,
    }
}

export function useCampaignDrawings(c: Campaign, sceneId: string, publication: number, draft: boolean, paused: boolean, created?: () => void) {
    const room = useRoom()
    const section = "table",
        url = `/campaigns/${c.id}/${section}/drawings`,
        client = useQueryClient(),
        user = c.me.userId,
        id = c.id,
        memberId = c.me.id
    const key = ["campaigns", user, id, "drawings", section, sceneId, publication]
    const refresh = useCallback(() => {
        void client.invalidateQueries({
            queryKey: ["campaigns", user, id, "drawings"],
        })
    }, [client, user, id])
    const query = useQuery({
        queryKey: key,
        enabled: !draft && !room?.ready,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<DrawingBoard>>(url, { signal, headers: { "X-Scene": sceneId } })).data),
        gcTime: 0,
        refetchInterval: room?.ready ? false : 15000,
        refetchOnReconnect: "always",
        refetchOnWindowFocus: "always",
        retry: false,
        structuralSharing: (a, b) => latestDrawings(a as DrawingBoard | undefined, b as DrawingBoard),
    })
    const outdated = !!query.data && query.data.version !== publication
    const data = draft || denied(query.error) || outdated ? undefined : query.data
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async ({ cmd, operation, finish }: Pending) =>
            room
                ? room.command("drawings", cmd, operation, finish)
                : unwrapApi(
                      (
                          await api.post<ApiResponse<DrawingResult>>(url + "/commands", cmd, {
                              headers: { "X-Operation": operation, "If-Match": publication, "X-Access-Version": c.accessVersion, "X-Scene": sceneId },
                          })
                      ).data,
                  ),
        onMutate: async ({ cmd, tempId }) => {
            await client.cancelQueries({ queryKey: key })
            const previous = client.getQueryData<DrawingBoard>(key)
            return { previous, cmd, tempId }
        },
        onSuccess: (result, _vars, context) => {
            const current = client.getQueryData<DrawingBoard>(key)
            if (current && context && current.revision + 1 === result.revision)
                client.setQueryData<DrawingBoard>(key, applyBoard(current, context.cmd, memberId, undefined, result))
            if (context?.cmd.action === "create") created?.()
            if (!result.synced) toast.warning("Desenho salvo. A sincronização da mesa pode demorar.")
        },
        onError: (e) => {
            if (isAxiosError(e) && e.response?.status === 409)
                return void toast.error("O desenho ou a cena da mesa mudou. Revise a mesa antes de continuar.")
            toast.error(apiErrorMessage(e, "Não foi possível salvar o desenho. Confira a mesa e tente novamente."))
        },
        onSettled: async (_, error) => {
            if (room?.ready && !error) return
            await client.invalidateQueries({ queryKey: ["campaigns", user, id, "tokens", "table"] })
            await client.invalidateQueries({ queryKey: key })
        },
    })
    // Um pedido por vez. Os desenhos soltos durante um salvamento esperam aqui, visíveis e em ordem.
    const [queue, setQueue] = useState<Pending[]>([]),
        sending = useRef(false),
        waiting = useRef(0)
    const unavailable = draft || paused || room?.ready === false || !data || query.isError,
        saving = mutation.isPending || (!mutation.isError && queue.length > 0),
        blocked = unavailable || saving
    const pending = mutation.variables
    async function send(item: Pending) {
        sending.current = true
        // A falha já aparece em `failed`; sem ela resolvida, a fila não anda.
        await mutation.mutateAsync(item).catch(() => undefined)
        sending.current = false
        setQueue((old) => old.filter((i) => i.operation !== item.operation))
    }
    useEffect(() => {
        waiting.current = queue.filter((i) => i.operation !== pending?.operation).length
        if (queue.length && !unavailable && !mutation.isPending && !mutation.isError && !sending.current) void send(queue[0])
    })
    useEffect(
        () => () => {
            if (waiting.current) toast.warning("A mesa mudou antes de salvar todos os desenhos. Confira a cena e refaça os que faltarem.")
        },
        [],
    )
    const unsent = [
        ...(pending && mutation.isPending ? [pending] : []),
        // O que acabou de falhar aparece no aviso, não no mapa.
        ...queue.filter((i) => i.operation !== pending?.operation),
    ].filter((i) => i.cmd.action === "create" && i.operation !== room?.drawingOperation)
    const preview = data && unsent.reduce((board, i) => applyBoard(board, i.cmd, memberId, i.tempId), data)
    return {
        data,
        items: preview?.items ?? [],
        failed: mutation.isError ? pending?.cmd : undefined,
        retry: () => {
            if (pending && !blocked && !sending.current) void send(pending)
        },
        discard: mutation.reset,
        revision: data?.revision ?? 0,
        /** Indisponível ou salvando. Para criar um desenho, só `unavailable` impede: o resto espera na fila. */
        blocked,
        unavailable,
        outdated,
        error: query.isError,
        refresh,
        realtimeOffline: false,
        /** Sem rejeitar: a falha já aparece em `failed`. Um desenho novo pode esperar o pedido anterior. */
        async commit(cmd: Command) {
            const queued = sending.current || mutation.isPending || mutation.isError || queue.length > 0
            if (unavailable || (queued && cmd.action !== "create")) return
            // A autoria do desenho segue o token ativo no momento da criação.
            if (cmd.action === "create" && room?.acting && !cmd.as) cmd = { ...cmd, as: room.acting }
            const tempId = cmd.action === "create" ? randomId() : undefined
            const finish = cmd.action === "create" ? room?.finalizePreview() : undefined
            const item = { cmd, tempId, operation: randomId(), finish }
            if (queued) setQueue((old) => [...old, item])
            else await send(item)
        },
    }
}

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { Draft, Availability } from "../battlemaps/schema"
import type { Library } from "../scenes/schema"
import type { Projection } from "../barriers/schema"
export type Summary = { _id: string; name: string; versionId?: string; job?: string; saved?: number; updated?: string }
const denied = (e: unknown) => isAxiosError(e) && [401, 403, 404].includes(e.response?.status ?? 0)
type Write = { cmd: string; input?: unknown; draft?: Draft }
/** Retorno por chamada: o diálogo fecha no sucesso e mostra o erro sem perder o trabalho (DND-115). */
export type RunOptions = { onSuccess?: (d: Draft) => void; onError?: (message: string, code?: string) => void }
const failure = (e: unknown) => apiErrorMessage(e, "Falha ao salvar. Repita a operação.")
export function useCampaignBattlemaps(c: Campaign, start?: string) {
    const client = useQueryClient(),
        key = ["campaigns", c.me.userId, c.id],
        root = `/campaigns/${c.id}`,
        path = root + "/battlemaps"
    const [id, open] = useState(start),
        [lost, revoke] = useState(false),
        [target, pick] = useState("")
    const pending = useRef({ signature: "", operation: "" }),
        // Rascunho já criado por "Solicitar planta": repetir a confirmação retoma a planta dele (mesmo X-Operation), sem
        // criar outro rascunho nem outro job (DND-115).
        requested = useRef<{ setup: string; draft: Draft }>(undefined)
    async function get<T>(url: string, signal: AbortSignal) {
        try {
            return unwrapApi((await api.get<ApiResponse<T>>(url, { signal })).data)
        } catch (e) {
            if (denied(e) && !signal.aborted) revoke(true)
            throw e
        }
    }
    const query = { gcTime: 0, retry: false, refetchInterval: 15000, enabled: !lost }
    const list = useQuery({ ...query, queryKey: [...key, "battlemaps"], queryFn: ({ signal }) => get<Summary[]>(path, signal) })
    const draft = useQuery({
        ...query,
        enabled: !!id && !lost,
        queryKey: [...key, "battlemaps", id],
        queryFn: ({ signal }) => get<Draft>(path + "/" + id, signal),
        refetchInterval: (q) => (q.state.data?.job ? 2000 : 15000),
    })
    const capacity = useQuery({
        ...query,
        queryKey: [...key, "battlemaps", "availability"],
        queryFn: ({ signal }) => get<Availability>(path + "/availability", signal),
    })
    const scenes = useQuery({
        ...query,
        enabled: !!draft.data?.saved && !lost,
        queryKey: [...key, "scenes", "battlemap"],
        queryFn: ({ signal }) => get<Library>(root + "/scenes", signal),
    })
    const barriers = useQuery({
        ...query,
        enabled: !!target && !lost,
        queryKey: [...key, "battlemaps", "target", target],
        queryFn: ({ signal }) => get<Projection>(root + `/scenes/${target}/barriers`, signal),
    })
    const action = useMutation({
        gcTime: 0,
        retry: false,
        networkMode: "always",
        mutationFn: async ({ cmd, input, draft: d }: Write) => {
            const rev = d?.revision ?? 0,
                signature = JSON.stringify([cmd, d?.id, rev, input])
            if (pending.current.signature !== signature) pending.current = { signature, operation: randomId() }
            const result = await api.request<ApiResponse<Draft>>({
                method: cmd === "edit" ? "PATCH" : "POST",
                url: path + (d ? "/" + d.id + (cmd === "edit" ? "" : "/" + cmd) : ""),
                data: input ?? {},
                headers: { "X-Operation": pending.current.operation, "If-Match": rev, "X-Access-Version": c.accessVersion },
            })
            return unwrapApi(result.data)
        },
        onError: (e) => {
            if (denied(e)) {
                revoke(true)
                client.removeQueries({ queryKey: [...key, "battlemaps"] })
            }
        },
        onSuccess: async (d) => {
            pending.current.signature = ""
            await client.cancelQueries({ queryKey: [...key, "battlemaps", d.id] })
            client.setQueryData([...key, "battlemaps", d.id], d)
            open(d.id)
            void client.invalidateQueries({ queryKey: key })
        },
    })
    const call = (vars: Write, o?: RunOptions) =>
        action.mutate(vars, { onSuccess: (d) => o?.onSuccess?.(d), onError: (e) => o?.onError?.(failure(e), apiErrorCode(e) ?? undefined) })
    const forbidden = lost || [draft, list, capacity, scenes, barriers].some((q) => denied(q.error))
    useEffect(() => {
        if (!forbidden) return
        client.removeQueries({ queryKey: ["campaigns", c.me.userId, c.id, "battlemaps"] })
        client.removeQueries({ queryKey: ["campaigns", c.me.userId, c.id, "scenes", "battlemap"] })
    }, [forbidden, client, c.me.userId, c.id])
    return {
        open,
        id,
        target,
        pick,
        list: list.data ?? [],
        draft: draft.data,
        capacity: capacity.data,
        scenes: scenes.data?.items ?? [],
        view: barriers.data,
        forbidden,
        loading: { list: list.isPending, draft: !!id && draft.isPending, capacity: capacity.isPending },
        busy: action.isPending || !!draft.data?.job,
        pendingCmd: action.isPending ? action.variables?.cmd : undefined,
        run: (cmd: string, input?: unknown, o?: RunOptions) => call({ cmd, input, draft: cmd === "create" ? undefined : draft.data }, o),
        /** Cria o rascunho e já solicita a planta (uma ação só). Se a planta falhar, o rascunho criado fica aberto. */
        request: (setup: unknown, o?: RunOptions, input?: unknown) => {
            const key = JSON.stringify(setup)
            const plan = (created: Draft) => {
                requested.current = { setup: key, draft: created }
                call(
                    { cmd: "plan", draft: created, input },
                    {
                        onSuccess: (d) => {
                            requested.current = undefined
                            o?.onSuccess?.(d)
                        },
                        onError: o?.onError,
                    },
                )
            }
            if (requested.current?.setup === key) return plan(requested.current.draft)
            requested.current = undefined
            call({ cmd: "create", input: setup }, { onSuccess: plan, onError: o?.onError })
        },
        edit: (draft: Draft, input: unknown, done: () => void) => action.mutate({ cmd: "edit", input, draft }, { onSuccess: done }),
        error: action.error
            ? failure(action.error)
            : draft.error || list.error
              ? "Falha ao consultar. A consulta será retomada."
              : draft.data?.error,
    }
}
export type Workspace = ReturnType<typeof useCampaignBattlemaps>

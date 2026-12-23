"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { applyEdit, PlanError } from "../plan/commands"
import { planIssues } from "../plan/reachability"
import type { PlanCommand, PlanVersionInput } from "../plan/schema"
import type { CampaignPlanDto, PlanEditDto, PlanVersionDetailDto, PlanVersionDto } from "../plan/types"
import { campaignJournalKey, loadJournalEntry } from "./useCampaignJournal"
import { lostAccess, preparationOverviewKey } from "./useCampaignWorld"

/** Plano da campanha (DND-126), só do mestre. `campaigns.plan.changed`, o diário e as cenas invalidam a chave inteira. */
export const campaignPlanKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "plan"] as const

const path = (campaignId: string) => `/campaigns/${campaignId}/plan`

interface Edit {
    operation: string
    commands: readonly PlanCommand[]
    /** Revisão que o mestre viu; nula quando a edição veio logo depois de outra dele, ainda a caminho: vale a que essa gravar. */
    seen: number | null
    done: (result: PlanEditResult) => void
}
export type PlanEditResult = "saved" | "conflict" | "failed"

/** As edições a caminho por cima do que o servidor confirmou. A que não se aplica mais (já veio na leitura) é ignorada. */
export function withPending(plan: CampaignPlanDto, pending: readonly Pick<Edit, "commands">[]): CampaignPlanDto {
    if (!pending.length) return plan
    let content = { nodes: plan.nodes, paths: plan.paths, arcs: plan.arcs, currentNodeId: plan.currentNodeId, story: plan.story }
    for (const { commands } of pending) {
        try {
            content = applyEdit(content, commands)
        } catch {
            /* A resposta do servidor decide. */
        }
    }
    return { ...plan, ...content, issues: planIssues(content) }
}

/**
 * Lê e edita o plano. Cada edição aparece na hora, por cima da última leitura, e segue em fila: uma por vez, com a revisão que
 * o mestre viu. Num conflito a fila é descartada, o plano atual volta e nada é refeito sozinho.
 */
export function useCampaignPlan(campaignId: string, active = true) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const [root, key] = useMemo(() => [campaignPlanKey(userId, campaignId), [...campaignPlanKey(userId, campaignId), "current"]] as const, [userId, campaignId])
    const query = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<CampaignPlanDto>>(path(campaignId), { signal })).data),
        enabled: active,
        retry: false,
    })
    const [pending, setPending] = useState<readonly Edit[]>([])
    const queue = useRef<Edit[]>([])
    const sending = useRef(false)
    /** Revisões que nasceram desta tela: uma edição começada antes delas não é conflito. */
    const own = useRef(new Set<number>())
    const alive = useRef(true)
    useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
        }
    }, [])

    const server = query.isError && lostAccess(query.error) ? undefined : query.data
    const plan = useMemo(() => server && withPending(server, pending), [server, pending])
    const latest = useRef(plan)
    useLayoutEffect(() => {
        latest.current = plan
    }, [plan])

    const keep = useCallback(
        (next: CampaignPlanDto, before: CampaignPlanDto | undefined) => {
            client.setQueryData(key, next)
            void client.invalidateQueries({ queryKey: [...root, "versions"] })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaignId) })
            if (before && before.originalVersion === null && next.originalVersion !== null) toast.info("O plano de antes desta mudança foi guardado como plano original.")
        },
        [client, key, root, userId, campaignId],
    )

    const flush = useCallback(async () => {
        if (sending.current) return
        sending.current = true
        const settle = (edits: Edit[], result: PlanEditResult) => {
            queue.current = queue.current.filter((edit) => !edits.includes(edit))
            if (alive.current) setPending([...queue.current])
            for (const edit of edits) edit.done(result)
        }
        // A leitura que volta de uma edição pode já trazer a de outra aba, que ele não viu: a seguinte parte só do que a anterior gravou.
        let last: number | null = null
        for (let edit = queue.current[0]; edit; edit = queue.current[0]) {
            const before = client.getQueryData<CampaignPlanDto>(key)
            const revision: number = edit.seen ?? last ?? before?.revision ?? 0
            const send = async () => unwrapApi((await api.post<ApiResponse<PlanEditDto>>(`${path(campaignId)}/commands`, { commands: edit.commands }, { headers: { "If-Match": String(revision), "X-Operation": edit.operation } })).data)
            try {
                // Sem resposta, a mesma operação vai de novo: se já tinha sido gravada, o servidor só a devolve.
                const { savedRevision, ...saved } = await send().catch((error: unknown) => (isAxiosError(error) && !error.response ? send() : Promise.reject(error)))
                last = savedRevision
                own.current.add(savedRevision)
                await client.cancelQueries({ queryKey: key })
                keep(saved, before)
                settle([edit], "saved")
            } catch (error) {
                const conflict = apiErrorCode(error) === "REVISION_CONFLICT"
                toast.error(apiErrorMessage(error, "Não foi possível salvar o plano. Verifique a conexão e tente de novo."))
                await client.invalidateQueries({ queryKey: root })
                // As seguintes foram feitas em cima desta: nenhuma é refeita sozinha.
                settle([...queue.current], conflict ? "conflict" : "failed")
            }
        }
        sending.current = false
    }, [campaignId, client, keep, key, root])

    /** Aplica já na tela e grava. `seen` é a revisão do começo do gesto ou do texto digitado; sem ela, a que está na tela. */
    const run = useCallback(
        (commands: readonly PlanCommand[], seen?: number): Promise<PlanEditResult> => {
            const now = latest.current
            if (!now || !commands.length) return Promise.resolve("failed")
            try {
                latest.current = { ...now, ...applyEdit({ nodes: now.nodes, paths: now.paths, arcs: now.arcs, currentNodeId: now.currentNodeId, story: now.story }, commands) }
            } catch (error) {
                if (!(error instanceof PlanError)) throw error
                toast.error(error.message)
                return Promise.resolve("failed")
            }
            // Entre o que ele viu e o que está na tela só há edições desta mesma tela.
            const mine = (from: number) => Array.from({ length: Math.max(0, now.revision - from) }, (_, i) => from + i + 1).every((revision) => own.current.has(revision))
            const chained = queue.current.length > 0 && (seen === undefined || mine(seen))
            return new Promise((done) => {
                queue.current.push({ operation: randomId(), commands, seen: chained ? null : seen === undefined || mine(seen) ? now.revision : seen, done })
                setPending([...queue.current])
                void flush()
            })
        },
        [flush],
    )

    return { query, plan, saving: pending.length > 0, run, keep }
}
export type PlanRun = ReturnType<typeof useCampaignPlan>["run"]

export function useCampaignPlanVersions(campaignId: string, enabled: boolean) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignPlanKey(userId, campaignId), "versions", "list"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PlanVersionDto[]>>(`${path(campaignId)}/versions`, { signal })).data),
        enabled,
        retry: false,
    })
}

export function useCampaignPlanVersion(campaignId: string, version: number | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignPlanKey(userId, campaignId), "versions", version],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PlanVersionDetailDto>>(`${path(campaignId)}/versions/${version}`, { signal })).data),
        enabled: version !== null,
        retry: false,
    })
}

/** Marca no diário que a entrada ligada a um item já aconteceu, sem abrir o editor. */
export function useMarkHappened(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    return useMutation({
        mutationFn: async (entryId: string) => {
            const entry = await loadJournalEntry(campaignId, entryId)
            return unwrapApi((await api.post<ApiResponse<unknown>>(`/campaigns/${campaignId}/journal/entries/${entryId}/happened`, { happened: true }, { headers: { "If-Match": String(entry.master?.revision ?? 0) } })).data)
        },
        onSuccess: () => toast.success("Marcado como acontecido."),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível marcar como acontecido.")),
        onSettled: () => Promise.all([client.invalidateQueries({ queryKey: campaignPlanKey(userId, campaignId) }), client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) })]),
    })
}
export function useCampaignPlanVersionActions(campaignId: string, revision: number, keep: ReturnType<typeof useCampaignPlan>["keep"]) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const refresh = () => client.invalidateQueries({ queryKey: campaignPlanKey(userId, campaignId) })
    const headers = () => ({ headers: { "If-Match": String(revision), "X-Operation": randomId() } })
    const save = useMutation({
        mutationFn: async (input: PlanVersionInput) => unwrapApi((await api.post<ApiResponse<unknown>>(`${path(campaignId)}/versions`, input, headers())).data),
        onSuccess: (_data, input) => {
            toast.success(input.kind === "original" ? "Plano original definido." : "Versão salva.")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a versão.")),
        onSettled: refresh,
    })
    const restore = useMutation({
        mutationFn: async (version: number) => unwrapApi((await api.post<ApiResponse<CampaignPlanDto>>(`${path(campaignId)}/versions/${version}/restore`, null, headers())).data),
        onSuccess: (plan) => {
            keep(plan, undefined)
            toast.success("Plano restaurado. O de antes ficou guardado nas versões.")
        },
        onError: (error) => {
            toast.error(apiErrorMessage(error, "Não foi possível restaurar o plano."))
            void refresh()
        },
    })
    return { save, restore }
}

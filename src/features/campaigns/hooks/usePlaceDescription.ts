"use client"

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { PlaceDescriptionDto, PlaceRequest } from "../scene-prep/description"
import { openDrafts, sameRequest, type PlaceDrafts, type PlaceEdit } from "../scene-prep/description-drafts"
import { campaignScenePrepKey } from "./useCampaignScenePrep"

const SAVE_MS = 800
const REFRESH_MS = 3000

export type SaveProblem = { type: "conflict" } | { type: "error"; message: string }

/**
 * Descrição do lugar da cena (DND-154). O que o mestre escreve vale na tela e é salvo sozinho; até salvar, nada que chega do
 * servidor passa por cima, e reabrir a janela traz o texto de volta. Os pedidos devolvem a mensagem do erro, ou `null` quando dão certo.
 */
export function usePlaceDescription(campaignId: string, sceneId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignScenePrepKey(userId, campaignId), "description", sceneId]
    const path = `/campaigns/${campaignId}/scene-prep/${sceneId}/description`
    const name = userId ? `campaigns:place-description:${userId}:${campaignId}:${sceneId}` : null
    const query = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PlaceDescriptionDto>>(path, { signal })).data),
        retry: false,
        refetchInterval: ({ state }) => (state.data?.generating ? REFRESH_MS : false),
    })
    const canEdit = !!query.data?.canEdit
    const [ready, setReady] = useState(false)
    // Só abre para edição depois de procurar o que ficou sem salvar: digitar antes passaria por cima.
    const dto = ready || !name || !canEdit ? query.data : undefined
    const [edit, setEdit] = useState<PlaceEdit | null>(null)
    const [problem, setProblem] = useState<SaveProblem | null>(null)
    const [saving, setSaving] = useState(false)
    const latest = useRef<PlaceEdit | null>(null)
    const drafts = useRef<PlaceDrafts | null>(null)
    const sending = useRef<Promise<string | null> | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    const operation = useRef<string>(undefined)

    const put = (next: PlaceEdit | null) => {
        const before = latest.current
        latest.current = next
        setEdit(next)
        if (next) drafts.current?.write(next)
        else if (before) drafts.current?.remove(before.request)
    }
    /** O servidor tem este texto: só fica pendente o que foi escrito depois. */
    const settle = (sent: PlaceEdit, revision: number) => {
        const now = latest.current
        put(!now || now.request === sent.request ? null : { ...now, base: revision })
        setProblem(null)
    }
    async function post(action: "save" | "generate" | "stop", revision: number, body: unknown = {}, headers: Record<string, string> = {}) {
        const next = unwrapApi((await api.post<ApiResponse<PlaceDescriptionDto>>(`${path}/${action}`, body, { headers: { "If-Match": revision, ...headers } })).data)
        // Uma leitura antiga em curso não pode voltar por cima da resposta.
        await client.cancelQueries({ queryKey: key })
        client.setQueryData(key, next)
        return next
    }
    async function push(sent: PlaceEdit): Promise<string | null> {
        setSaving(true)
        try {
            const { revision } = await post("save", sent.base, sent.request)
            settle(sent, revision)
            return null
        } catch (error) {
            const conflict = apiErrorCode(error) === "REVISION_CONFLICT"
            if (conflict) {
                await client.invalidateQueries({ queryKey: key })
                // O mesmo texto já está salvo (a resposta se perdeu ou outra janela o recuperou): não há o que escolher.
                const now = client.getQueryData<PlaceDescriptionDto>(key)
                if (now && sameRequest(now.request, sent.request)) {
                    settle(sent, now.revision)
                    return null
                }
            }
            const message = conflict ? "A descrição mudou em outra janela. Escolha qual texto vale." : apiErrorMessage(error, "Não foi possível salvar a descrição. Verifique a conexão e tente de novo.")
            setProblem(conflict ? { type: "conflict" } : { type: "error", message })
            return message
        } finally {
            setSaving(false)
        }
    }
    /** Salva tudo o que falta, um pedido por vez. */
    async function flush(): Promise<string | null> {
        clearTimeout(timer.current)
        while (latest.current) {
            sending.current ??= push(latest.current).finally(() => {
                sending.current = null
            })
            const failed = await sending.current
            if (failed) return failed
        }
        return null
    }
    function resume(opened: PlaceDrafts) {
        drafts.current = opened
        const { kept } = opened
        const saved = client.getQueryData<PlaceDescriptionDto>(key)
        if (latest.current) opened.write(latest.current)
        else if (kept && saved && sameRequest(kept.request, saved.request)) opened.remove(kept.request)
        else if (kept) {
            latest.current = kept
            setEdit(kept)
            // Salva sobre a revisão em que foi escrito: se a cena mudou depois, o mestre escolhe.
            void flush()
        }
        setReady(true)
    }
    const last = useRef({ flush, resume })
    useEffect(() => {
        last.current = { flush, resume }
    })
    // Saiu sem passar pelo aviso da janela (a tela foi trocada): ainda tenta salvar.
    useEffect(() => () => void last.current.flush(), [])
    useEffect(() => {
        if (!name || !canEdit) return
        let left = false
        void openDrafts(name).then((opened) => {
            if (!left) last.current.resume(opened)
        })
        return () => {
            left = true
        }
    }, [name, canEdit])

    function update(request: PlaceRequest) {
        if (!dto?.canEdit) return
        put({ request, base: latest.current?.base ?? dto.revision })
        clearTimeout(timer.current)
        // Em conflito, quem decide qual texto vale é o mestre.
        if (problem?.type !== "conflict") timer.current = setTimeout(() => void last.current.flush(), SAVE_MS)
    }
    async function attempt(run: () => Promise<unknown>, fallback: string): Promise<string | null> {
        try {
            await run()
            return null
        } catch (error) {
            void client.invalidateQueries({ queryKey: key })
            return apiErrorMessage(error, fallback)
        }
    }
    return {
        dto,
        request: edit?.request ?? dto?.request,
        failed: query.isError && !query.data ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : null,
        retry: () => void query.refetch(),
        pending: !!edit,
        saving,
        problem,
        update,
        flush,
        /** Fica com o texto desta janela, por cima do que está salvo. */
        keepMine: async () => {
            const { data } = await query.refetch()
            if (!data || !latest.current) return
            put({ ...latest.current, base: data.revision })
            setProblem(null)
            await flush()
        },
        /** Fica com o que está salvo e descarta o texto desta janela. */
        useSaved: () => {
            clearTimeout(timer.current)
            put(null)
            setProblem(null)
        },
        /** `seen`: o pedido que o mestre via ao confirmar. A IA nunca substitui um texto que não estava na tela. */
        generate: async (seen: PlaceRequest) => {
            const unsaved = await flush()
            if (unsaved) return unsaved
            const now = client.getQueryData<PlaceDescriptionDto>(key)
            if (now && (now.request.description !== seen.description || now.request.environment !== seen.environment)) return "A descrição mudou em outra janela enquanto este aviso estava aberto. Volte, confira o texto atual e peça de novo."
            // Sem resposta, repetir usa a mesma operação: o servidor não paga outra chamada.
            operation.current ??= randomId()
            return attempt(async () => {
                await post("generate", now?.revision ?? 0, {}, { "X-Operation": operation.current! })
                operation.current = undefined
            }, "Não foi possível pedir a descrição. Tente de novo.")
        },
        /** Para só a geração que estava na tela. */
        stop: (generation: string) => attempt(() => post("stop", dto?.revision ?? 0, {}, { "X-Operation": generation }), "Não foi possível parar a geração. Tente de novo."),
    }
}
export type PlaceDescriptionState = ReturnType<typeof usePlaceDescription>

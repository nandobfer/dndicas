"use client"

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { placeRequest, type PlaceDescriptionDto, type PlaceRequest } from "../scene-prep/description"
import { campaignScenePrepKey } from "./useCampaignScenePrep"

const SAVE_MS = 800
const REFRESH_MS = 3000

/** O que ainda não foi salvo, e sobre qual revisão foi escrito. */
const pendingEdit = z.object({ request: placeRequest, base: z.number().int().min(0) })
type Edit = z.infer<typeof pendingEdit>
export type SaveProblem = { type: "conflict" } | { type: "error"; message: string }

const same = (a: PlaceRequest, b: PlaceRequest) => placeRequest.keyof().options.every((field) => a[field] === b[field])
/** O que ainda não foi salvo, guardado no navegador: uma falha de envio seguida de recarga não perde o texto. */
const drafts = {
    read: (name: string): Edit | null => {
        try {
            return pendingEdit.safeParse(JSON.parse(localStorage.getItem(name) ?? "null")).data ?? null
        } catch {
            return null
        }
    },
    write: (name: string, edit: Edit) => {
        try {
            localStorage.setItem(name, JSON.stringify(edit))
        } catch {
            // Sem armazenamento, o texto continua valendo enquanto a janela estiver aberta.
        }
    },
    /** Só tira o texto que foi salvo ou descartado: outra janela pode ter guardado o dela. */
    remove: (name: string, request: PlaceRequest) => {
        const kept = drafts.read(name)
        if (kept && same(kept.request, request)) localStorage.removeItem(name)
    },
}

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
    const dto = query.data
    const [edit, setEdit] = useState<Edit | null>(null)
    const [problem, setProblem] = useState<SaveProblem | null>(null)
    const [saving, setSaving] = useState(false)
    const latest = useRef<Edit | null>(null)
    const sending = useRef<Promise<string | null> | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    const operation = useRef<string>(undefined)

    const put = (next: Edit | null) => {
        const before = latest.current
        latest.current = next
        setEdit(next)
        if (name && next) drafts.write(name, next)
        else if (name && before) drafts.remove(name, before.request)
    }
    /** O servidor tem este texto: só fica pendente o que foi escrito depois. */
    const settle = (sent: Edit, revision: number) => {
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
    async function push(sent: Edit): Promise<string | null> {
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
                if (now && same(now.request, sent.request)) {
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
    const last = useRef(flush)
    useEffect(() => {
        last.current = flush
    })
    // Saiu sem passar pelo aviso da janela (a tela foi trocada): ainda tenta salvar.
    useEffect(() => () => void last.current(), [])
    const resumed = useRef<string>(undefined)
    useEffect(() => {
        if (!name || !dto?.canEdit || resumed.current === name) return
        const start = setTimeout(() => {
            resumed.current = name
            const kept = drafts.read(name)
            if (!kept || latest.current) return
            if (same(kept.request, dto.request)) return drafts.remove(name, kept.request)
            latest.current = kept
            setEdit(kept)
            // Salva sobre a revisão em que foi escrito: se a cena mudou depois, o mestre escolhe.
            void last.current()
        })
        return () => clearTimeout(start)
    }, [name, dto])

    function update(request: PlaceRequest) {
        if (!dto?.canEdit) return
        put({ request, base: latest.current?.base ?? dto.revision })
        clearTimeout(timer.current)
        // Em conflito, quem decide qual texto vale é o mestre.
        if (problem?.type !== "conflict") timer.current = setTimeout(() => void last.current(), SAVE_MS)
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
        failed: query.isError && !dto ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : null,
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

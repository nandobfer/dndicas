"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { z } from "zod"
import { EDITABLE_ROUTES } from "../session-routes/constants"
import type { RouteExtra } from "../session-routes/types"

/** O que o mestre escreve numa cena de um caminho. O estado da cena (mantida, condensada…) vale na hora e não fica aqui. */
export interface SceneText {
    minutes: number | null
    how: string
    transition: string
}
/** Para onde o mestre está levando uma pista, e como ela é descoberta lá. */
export interface ClueText {
    sceneId: string | null
    text: string
}
interface DraftOf<Kind extends string, Value> {
    kind: Kind
    sessionId: string
    route: (typeof EDITABLE_ROUTES)[number]
    /** Cena do roteiro, a nova do Estendido, ou a pista. */
    id: string
    title: string
    value: Value
    /** O que estava salvo quando ele começou; nulo numa cena que ainda não existe. */
    base: Value | null
}
export type RouteDraft = DraftOf<"scene", SceneText> | DraftOf<"extra", RouteExtra> | DraftOf<"clue", ClueText>
export const draftKey = ({ sessionId, route, id }: Pick<RouteDraft, "sessionId" | "route" | "id">) => `${sessionId}:${route}:${id}`

const text = z.object({ minutes: z.number().nullable(), how: z.string(), transition: z.string() })
const extra = z.object({ id: z.string(), title: z.string(), summary: z.string(), text: z.string(), minutes: z.number().nullable(), after: z.string().nullable(), involved: z.array(z.string()), sceneId: z.string().nullable(), imageId: z.string().nullable(), locked: z.boolean() })
const clue = z.object({ sceneId: z.string().nullable(), text: z.string() })
const common = { sessionId: z.string(), route: z.enum(EDITABLE_ROUTES), id: z.string(), title: z.string() }
const stored = z.array(z.discriminatedUnion("kind", [z.object({ ...common, kind: z.literal("scene"), value: text, base: text.nullable() }), z.object({ ...common, kind: z.literal("extra"), value: extra, base: extra.nullable() }), z.object({ ...common, kind: z.literal("clue"), value: clue, base: clue.nullable() })]))

function read(key: string): ReadonlyMap<string, RouteDraft> {
    try {
        const { data } = stored.safeParse(JSON.parse(window.sessionStorage.getItem(key) ?? "[]"))
        return new Map((data ?? []).map((draft) => [draftKey(draft), draft]))
    } catch {
        return new Map()
    }
}

/**
 * Textos dos caminhos ainda não salvos (DND-175), por pessoa e campanha. Ficam na aba do navegador: trocar de cena ou de caminho, um
 * erro, um conflito ou recarregar a página não os apaga.
 */
export function useRouteDrafts(userId: string, campaignId: string) {
    const key = `caminhos:${userId}:${campaignId}`
    const [drafts, change] = useState(() => read(key))
    useEffect(() => {
        try {
            if (drafts.size) window.sessionStorage.setItem(key, JSON.stringify([...drafts.values()]))
            else window.sessionStorage.removeItem(key)
        } catch {
            /* Sem armazenamento, o texto só não sobrevive a recarregar a página. */
        }
    }, [key, drafts])
    const set = useCallback((draft: RouteDraft) => change((before) => new Map(before).set(draftKey(draft), draft)), [])
    const drop = useCallback(
        (id: string) =>
            change((before) => {
                if (!before.has(id)) return before
                const next = new Map(before)
                next.delete(id)
                return next
            }),
        [],
    )
    /** A gravação valeu. O que foi escrito enquanto ela saía continua por salvar, sobre o que foi salvo. */
    const saved = useCallback(
        (sent: RouteDraft) =>
            change((before) => {
                const now = before.get(draftKey(sent))
                if (!now) return before
                const next = new Map(before)
                if (JSON.stringify(now.value) === JSON.stringify(sent.value)) next.delete(draftKey(sent))
                else next.set(draftKey(sent), { ...now, base: sent.value } as RouteDraft)
                return next
            }),
        [],
    )
    /** O estado da cena mudou e trouxe outra duração. O resto do texto, e a duração que ele digitou enquanto a mudança saía, ficam. */
    const resize = useCallback(
        (id: string, from: number | null, minutes: number | null) =>
            change((before) => {
                const now = before.get(id)
                if (now?.kind !== "scene" || (minutes !== null && now.value.minutes !== from)) return before
                return new Map(before).set(id, { ...now, value: { ...now.value, minutes } })
            }),
        [],
    )
    const clear = useCallback(() => change(new Map()), [])
    return useMemo(() => ({ drafts, set, drop, saved, resize, clear }), [drafts, set, drop, saved, resize, clear])
}
export type RouteDrafts = ReturnType<typeof useRouteDrafts>

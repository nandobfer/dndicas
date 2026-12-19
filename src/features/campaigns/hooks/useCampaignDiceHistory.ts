import { useInfiniteQuery } from "@tanstack/react-query"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { api } from "@/lib/api"
import type { Campaign } from "../types"
import type { Entry } from "../dice/schema"
import { mergeRolls } from "../dice/reconciliation"
import { denied } from "./useCampaignTable"

type Page = { items: Entry[]; more: boolean }
export function useCampaignDiceHistory(c: Campaign, connection: string) {
    const base = `/campaigns/${c.id}/table/rolls`
    const [live, setLive] = useState<Entry[]>([])
    const query = useInfiniteQuery({
        queryKey: ["campaigns", c.me.userId, c.id, "rolls", c.me.id, c.accessVersion],
        gcTime: 0,
        retry: false,
        staleTime: Infinity,
        initialPageParam: undefined as number | undefined,
        queryFn: async ({ pageParam, signal }): Promise<Page> => (await api.get(base, { params: { before: pageParam }, signal })).data.data,
        getNextPageParam: (last) => (last.more ? last.items.at(-1)?.sequence : undefined),
    })
    // Só uma resposta paginada pode avançar o cursor: um evento ao vivo pode ter chegado fora de ordem.
    const cursor = useRef<number | undefined>(undefined)
    const initial = query.data?.pages[0]
    const [failure, fail] = useState<unknown>(),
        [attempt, retry] = useState(0)
    useEffect(() => {
        if (!initial || !connection) return
        const controller = new AbortController(),
            { signal } = controller
        async function catchUp() {
            let after = cursor.current ?? initial?.items[0]?.sequence ?? 0
            while (!signal.aborted) {
                const page: Page = (await api.get(base, { params: { after }, signal })).data.data
                if (signal.aborted) return
                if (page.items.length) setLive((prev) => mergeRolls(prev, page.items))
                cursor.current = after = page.items.at(-1)?.sequence ?? after
                if (!page.more || !page.items.length) break
            }
            fail(undefined)
        }
        void catchUp().catch((e) => {
            if (!signal.aborted) fail(e)
        })
        return () => controller.abort()
    }, [initial, connection, attempt, base])
    const lost = denied(query.error) || denied(failure)
    useEffect(() => {
        if (lost) {
            setLive([])
            cursor.current = undefined
        }
    }, [lost])
    const add = useCallback((entry: Entry) => setLive((prev) => mergeRolls(prev, [entry])), [])
    return {
        query,
        base,
        lost,
        failure: !!failure,
        refresh: () => {
            if (query.isError) void query.refetch()
            else retry((n) => n + 1)
        },
        items: useMemo(() => lost ? [] : mergeRolls(live, ...(query.data?.pages.map((p) => p.items) ?? [])), [lost, live, query.data]),
        add,
    }
}

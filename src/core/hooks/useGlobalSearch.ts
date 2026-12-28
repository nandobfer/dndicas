"use client"

import { useCallback, useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useDebounce } from "./useDebounce"
import type { UnifiedEntity } from "@/core/utils/search-engine"
import { searchUnifiedEntitiesOnServer } from "@/core/utils/unified-search-client"

export type SearchResult = UnifiedEntity
const PAGE_SIZE = 20

export function useGlobalSearch({ enabled = true, scope = "global" } = {}) {
    const [query, setQuery] = useState("")
    const term = useDebounce(query.trim(), 500)
    const isSearching = enabled && query.trim() !== term
    const active = enabled && !isSearching && !!term
    const search = useInfiniteQuery({
        queryKey: ["catalog-search", scope, term],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => searchUnifiedEntitiesOnServer(term, PAGE_SIZE, pageParam),
        getNextPageParam: (last, pages) => last.length === PAGE_SIZE ? pages.length * PAGE_SIZE : undefined,
        enabled: active,
        retry: false,
        gcTime: 0,
    })
    const { fetchNextPage, isFetching, isError } = search
    const hasNextPage = active && search.hasNextPage
    const loadMore = useCallback(() => {
        // Após uma falha, só o botão de nova tentativa deve disparar a página.
        if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false })
    }, [hasNextPage, isFetching, isError, fetchNextPage])
    return {
        query, setQuery, isSearching, loadMore, hasNextPage,
        results: active ? search.data?.pages.flat() ?? [] : [],
        isLoading: active && isFetching && !search.data?.pages[0]?.length,
        isFetchingNextPage: active && search.isFetchingNextPage,
        isError: active && isError,
        refetch: () => search.isFetchNextPageError ? fetchNextPage() : search.refetch(),
    }
}

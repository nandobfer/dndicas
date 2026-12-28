/** @vitest-environment happy-dom */
import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { expect, it, vi } from "vitest"
import { useGlobalSearch } from "@/core/hooks/useGlobalSearch"

const fetchPage = vi.hoisted(() => vi.fn())
vi.mock("@/core/utils/unified-search-client", () => ({ searchUnifiedEntitiesOnServer: fetchPage }))
vi.mock("@/core/hooks/useDebounce", () => ({ useDebounce: (value: string) => value }))

function mount(enabled = true) {
    const client = new QueryClient()
    return renderHook((on) => useGlobalSearch({ enabled: on }), {
        initialProps: enabled,
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
}

it("só consulta quando habilitado e descarta a resposta do termo anterior", async () => {
    const first = Promise.withResolvers<unknown[]>()
    fetchPage.mockReturnValueOnce(first.promise).mockResolvedValueOnce([{ name: "novo" }])
    const { result, rerender } = mount(false)
    act(() => result.current.setQuery("antigo"))
    expect(fetchPage).not.toHaveBeenCalled()
    rerender(true)
    expect(fetchPage).toHaveBeenCalledWith("antigo", 20, 0)
    act(() => result.current.setQuery("novo"))
    await waitFor(() => expect(result.current.results).toEqual([{ name: "novo" }]))
    await act(async () => first.resolve([{ name: "antigo" }]))
    expect(result.current.results).toEqual([{ name: "novo" }])
})

it("permite repetir a página que falhou sem perder nem duplicar os itens", async () => {
    const page = Array.from({ length: 20 }, (_, id) => ({ id }))
    fetchPage.mockRejectedValueOnce(Error()).mockResolvedValueOnce(page).mockRejectedValueOnce(Error()).mockResolvedValueOnce([{ id: 20 }])
    const { result } = mount()
    act(() => result.current.setQuery("a"))
    await waitFor(() => expect(result.current.isError).toBe(true))
    await act(async () => { await result.current.refetch() })
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))
    act(() => result.current.loadMore())
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.results).toEqual(page)
    expect(result.current.hasNextPage).toBe(true)
    act(() => result.current.loadMore())
    expect(fetchPage).toHaveBeenCalledTimes(3)
    await act(async () => { await result.current.refetch() })
    await waitFor(() => expect(result.current.results).toEqual([...page, { id: 20 }]))
    expect(fetchPage.mock.calls.map(call => call[2])).toEqual([0, 0, 20, 20])
    expect(result.current.hasNextPage).toBe(false)
})

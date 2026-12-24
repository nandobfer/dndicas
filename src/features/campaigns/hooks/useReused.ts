"use client"

import { useMemo, useState } from "react"

type Reused<T> = ReadonlyMap<string, { key: string; item: T }>
function reuse<T extends { id: string }>(items: readonly T[], before?: Reused<T>): Reused<T> {
    return new Map(
        items.map((item) => {
            const key = JSON.stringify(item)
            const known = before?.get(item.id)
            return [item.id, known?.key === key ? known : { key, item }]
        }),
    )
}
/** Guarda o objeto anterior de cada item igual: o React Flow só mexe no que mudou, sem piscar. */
export function useReused<T extends { id: string }>(items: T[]): T[] {
    const [state, setState] = useState(() => ({ items, reused: reuse(items) }))
    const now = state.items === items ? state : { items, reused: reuse(items, state.reused) }
    if (now !== state) setState(now)
    const { reused } = now
    return useMemo(() => [...reused.values()].map(({ item }) => item), [reused])
}

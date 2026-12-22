"use client"

import { useEffect, useMemo, useRef } from "react"
import { findMatches } from "../../../../materials/text"

export interface TextRange {
    start: number
    end: number
}

/** O trecho citado; sem ele (ou quando não cabe no texto), as ocorrências do termo. */
export function useHighlights(text: string, cited: TextRange | null, term: string): TextRange[] {
    const { start, end } = cited ?? {}
    return useMemo(() => (start !== undefined && end !== undefined && end > start && end <= text.length ? [{ start, end }] : term.trim() ? findMatches(text, term) : []), [text, start, end, term])
}

/** Corta o texto nos destaques; os pedaços ímpares são os destacados. */
export function splitRanges(text: string, ranges: TextRange[], offset = 0): string[] {
    const pieces: string[] = []
    let at = 0
    for (const range of ranges) {
        const from = Math.max(at, range.start - offset)
        const to = Math.min(text.length, range.end - offset)
        if (to <= from) continue
        pieces.push(text.slice(at, from), text.slice(from, to))
        at = to
    }
    return [...pieces, text.slice(at)]
}

/** `offset`: onde este pedaço começa no texto da parte. */
export function Highlighted({ text, ranges, offset = 0 }: { text: string; ranges: TextRange[]; offset?: number }) {
    return splitRanges(text, ranges, offset).map((piece, i) =>
        i % 2 ? (
            <mark key={i} className="rounded bg-primary/40 px-0.5 text-white">
                {piece}
            </mark>
        ) : (
            piece
        ),
    )
}

/** Leva a rolagem ao primeiro destaque quando o lugar muda. */
export function useScrollToMark<T extends HTMLElement>(key: string) {
    const ref = useRef<T>(null)
    useEffect(() => {
        ref.current?.querySelector("mark, [data-cited]")?.scrollIntoView?.({ block: "center" })
    }, [key])
    return ref
}

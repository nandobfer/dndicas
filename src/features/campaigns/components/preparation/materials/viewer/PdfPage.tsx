"use client"

import { useEffect, useRef, useState } from "react"
import type { PDFDocumentProxy } from "pdfjs-dist"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/core/ui/skeleton"
import { findMatches } from "../../../../materials/text"

/** O PDF é aberto pelo endereço, por trechos (`Range`): um livro de 200 MB não é baixado inteiro para ver uma página. */
export function usePdf(url: string | null) {
    const [attempt, setAttempt] = useState(0)
    const key = `${attempt}:${url}`
    /** `pdf` nulo: não abriu. O que é de outro endereço ou tentativa não vale mais. */
    const [result, setResult] = useState<{ key: string; pdf: PDFDocumentProxy | null } | null>(null)
    useEffect(() => {
        if (!url) return
        let stopped = false
        let dispose = () => {}
        void (async () => {
            const lib = await import("pdfjs-dist")
            lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()
            if (stopped) return
            const task = lib.getDocument({ url, isEvalSupported: false, enableXfa: false, maxImageSize: 16000000, disableAutoFetch: true, disableStream: true })
            dispose = () => void task.destroy()
            const opened = await task.promise
            if (!stopped) setResult({ key, pdf: opened })
        })().catch(() => {
            if (!stopped) setResult({ key, pdf: null })
        })
        return () => {
            stopped = true
            dispose()
        }
    }, [url, key])
    const current = url && result?.key === key ? result : null
    return { pdf: current?.pdf ?? null, failed: current !== null && !current.pdf, retry: () => setAttempt((n) => n + 1) }
}

interface Box {
    left: number
    top: number
    width: number
    height: number
}
interface TextItem {
    str: string
    transform: number[]
    width: number
    height: number
    hasEOL: boolean
}

/** Retângulos (em % da página) do que casa com o texto procurado, medidos pelos itens de texto do próprio PDF. */
export function matchBoxes(items: readonly TextItem[], needle: string, page: { width: number; height: number; toViewport: (x: number, y: number) => number[] }): Box[] {
    let text = ""
    const placed = items.map((item) => {
        const start = text.length
        text += item.str + (item.hasEOL ? "\n" : "")
        return { item, start }
    })
    return findMatches(text, needle).flatMap((match) =>
        placed.flatMap(({ item, start }) => {
            const from = Math.max(match.start - start, 0)
            const to = Math.min(match.end - start, item.str.length)
            if (to <= from) return []
            const [, , , , x, y] = item.transform as [number, number, number, number, number, number]
            const height = item.height || Math.abs(item.transform[3]!)
            const [left, bottom] = page.toViewport(x + (item.width * from) / item.str.length, y - height * 0.2) as [number, number]
            const [right, top] = page.toViewport(x + (item.width * to) / item.str.length, y + height) as [number, number]
            return [{ left: (Math.min(left, right) / page.width) * 100, top: (Math.min(top, bottom) / page.height) * 100, width: (Math.abs(right - left) / page.width) * 100, height: (Math.abs(bottom - top) / page.height) * 100 }]
        }),
    )
}

export function PdfPage({ source: { pdf, failed, retry }, page, needle, zoom }: { source: ReturnType<typeof usePdf>; page: number; needle: string; zoom: number }) {
    const canvas = useRef<HTMLCanvasElement>(null)
    const first = useRef<HTMLSpanElement>(null)
    const key = `${page}:${needle}`
    /** `boxes` nulo: a página não pôde ser desenhada. */
    const [drawn, setDrawn] = useState<{ pdf: PDFDocumentProxy; key: string; boxes: Box[] | null } | null>(null)
    const current = drawn && drawn.pdf === pdf && drawn.key === key ? drawn : null
    const boxes = current?.boxes
    useEffect(() => {
        if (!pdf) return
        let stopped = false
        let cancel = () => {}
        void (async () => {
            const loaded = await pdf.getPage(page)
            const target = canvas.current
            if (stopped || !target) return
            const natural = loaded.getViewport({ scale: 1 })
            const viewport = loaded.getViewport({ scale: 2400 / Math.max(natural.width, natural.height) })
            target.width = viewport.width
            target.height = viewport.height
            const task = loaded.render({ canvas: target, viewport })
            cancel = () => task.cancel()
            await task.promise
            const found = needle.trim() ? await loaded.getTextContent() : null
            if (stopped) return
            const placed = found
                ? matchBoxes(found.items.filter((item) => "str" in item) as TextItem[], needle, { width: natural.width, height: natural.height, toViewport: (x, y) => natural.convertToViewportPoint(x, y) })
                : []
            setDrawn({ pdf, key, boxes: placed })
        })().catch(() => {
            if (!stopped) setDrawn({ pdf, key, boxes: null })
        })
        return () => {
            stopped = true
            cancel()
        }
    }, [pdf, page, needle, key])
    useEffect(() => {
        first.current?.scrollIntoView?.({ block: "center", inline: "nearest" })
    }, [boxes])
    if (failed || boxes === null) return <ErrorState card size="sm" title="Não foi possível mostrar esta página." onRetry={retry} />
    return (
        <div className="overflow-auto rounded-lg bg-black/30">
            <div className="relative mx-auto" style={{ width: `${zoom}%` }}>
                {/* Ao virar a página, a anterior fica à vista até a nova estar pronta. */}
                <canvas ref={canvas} role="img" aria-label={`Página ${page}`} aria-busy={!current} className={`block w-full rounded-lg ${drawn ? "" : "hidden"}`} />
                {!drawn && <Skeleton className="aspect-[1/1.41] w-full rounded-lg bg-white/[0.07]" />}
                {boxes?.map(({ left, top, width, height }, i) => (
                    <span key={i} ref={i ? undefined : first} data-testid="pdf-highlight" aria-hidden className="pointer-events-none absolute rounded-sm bg-primary/40 mix-blend-multiply" style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }} />
                ))}
            </div>
        </div>
    )
}

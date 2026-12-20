import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import type { PDFDocumentProxy } from "pdfjs-dist"
export function PdfViewer({ blob, zoom }: { blob: Blob; zoom: number }) {
    const canvas = useRef<HTMLCanvasElement>(null),
        [pdf, set] = useState<PDFDocumentProxy>(),
        [page, go] = useState(1),
        [error, fail] = useState(false)
    useEffect(() => {
        let stopped = false,
            dispose: () => void = () => {}
        void (async () => {
            const lib = await import("pdfjs-dist")
            lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()
            const data = await blob.arrayBuffer()
            if (stopped) return
            const task = lib.getDocument({ data, isEvalSupported: false, enableXfa: false, maxImageSize: 16000000 })
            dispose = () => {
                void task.destroy()
            }
            const doc = await task.promise
            if (!stopped) set(doc)
        })().catch(() => {
            if (!stopped) fail(true)
        })
        return () => {
            stopped = true
            dispose()
        }
    }, [blob])
    useEffect(() => {
        if (!pdf) return
        let stopped = false,
            cancel = () => {}
        void pdf
            .getPage(page)
            .then(async (p) => {
                const el = canvas.current
                if (stopped || !el) return
                const natural = p.getViewport({ scale: 1 }),
                    viewport = p.getViewport({ scale: 2400 / Math.max(natural.width, natural.height) })
                el.width = viewport.width
                el.height = viewport.height
                const task = p.render({ canvas: el, viewport })
                cancel = () => task.cancel()
                await task.promise
            })
            .catch(() => {
                if (!stopped) fail(true)
            })
        return () => {
            stopped = true
            cancel()
        }
    }, [pdf, page])
    if (error) return <p role="alert">Não foi possível abrir este PDF.</p>
    return (
        <>
            <div className="flex items-center gap-2">
                <Button disabled={page === 1} onClick={() => go(page - 1)}>
                    Anterior
                </Button>
                {pdf ? `${page} / ${pdf.numPages}` : "Abrindo PDF…"}
                <Button disabled={!pdf || page === pdf.numPages} onClick={() => go(page + 1)}>
                    Próxima
                </Button>
            </div>
            <canvas ref={canvas} className="max-w-none" style={{ width: zoom + "%" }} />
        </>
    )
}

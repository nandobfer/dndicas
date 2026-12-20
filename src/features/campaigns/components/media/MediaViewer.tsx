import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { PreparationWindow } from "../table/PreparationWindow"
import { base, readMedia, useMediaEvent } from "../../hooks/useCampaignMedia"
import type { Campaign } from "../../types"
import type { Material, Presentation } from "../../media/schema"
import { PdfViewer } from "./PdfViewer"
export function MediaViewer({ campaign, item, close }: { campaign: Campaign; item: Material | Presentation; close: () => void }) {
    const share = item.shareId,
        root = base(campaign),
        [zoom, set] = useState(100),
        [current, show] = useState<Material>(),
        [error, fail] = useState(false)
    const abort = useRef<AbortController | null>(null),
        closing = useRef(close)
    closing.current = close
    const revoke = () => {
        abort.current?.abort()
        show(undefined)
        closing.current()
        toast.info("O acesso ao material foi encerrado.")
    }
    async function check() {
        abort.current?.abort()
        const controller = new AbortController()
        abort.current = controller
        const timer = setTimeout(() => {
            if (!controller.signal.aborted) {
                controller.abort()
                show(undefined)
                fail(true)
            }
        }, 10000)
        try {
            const row = await readMedia<Material>(root + (share ? "/shares/" + share : "id" in item ? "/" + item.id : ""), controller.signal)
            if (controller.signal.aborted) return
            if ("type" in item && item.presentationId !== row.presentationId) {
                closing.current()
                return
            }
            show(row)
            fail(false)
        } catch (e) {
            if (controller.signal.aborted) return
            show(undefined)
            if (e instanceof Error && [401, 403, 404].includes(Number(e.cause))) revoke()
            else fail(true)
        } finally {
            clearTimeout(timer)
        }
    }
    useMediaEvent(campaign, (e) => {
        if (share && e.revoked && share === e.shareId) revoke()
        else void check()
    })
    useEffect(() => {
        void check()
        const timer = setInterval(check, 20000)
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") closing.current()
        }
        window.addEventListener("keydown", key)
        return () => {
            window.removeEventListener("keydown", key)
            abort.current?.abort()
            clearInterval(timer)
        }
    }, [item, root])
    return (
        <PreparationWindow editor title={current?.name ?? "Material"} close={close}>
            <div className="h-full space-y-3 overflow-auto p-4">
                {share && <p>Compartilhado pelo mestre</p>}
                <div className="flex gap-2">
                    <Button onClick={() => set(Math.max(25, zoom - 25))}>−</Button>
                    <Button onClick={() => set(100)}>Ajustar à janela</Button>
                    <Button onClick={() => set(Math.min(400, zoom + 25))}>+</Button>
                </div>
                {current ? (
                    <Content key={current.id} url={`${root}/${current.id}/file`} mime={current.mime} zoom={zoom} />
                ) : error ? (
                    <p role="alert">Exibição suspensa. Aguardando confirmação de acesso…</p>
                ) : (
                    "Carregando…"
                )}
            </div>
        </PreparationWindow>
    )
}
function Content({ url, mime, zoom }: { url: string; mime: string; zoom: number }) {
    const [data, set] = useState<Blob | string>(),
        [error, fail] = useState(false)
    useEffect(() => {
        let local = ""
        const abort = new AbortController()
        void fetch(url, { signal: abort.signal, cache: "no-store" })
            .then(async (r) => {
                if (!r.ok) throw Error()
                const content = mime === "text/plain" ? await r.text() : await r.blob()
                if (abort.signal.aborted) return
                set(typeof content === "string" || mime === "application/pdf" ? content : (local = URL.createObjectURL(content)))
            })
            .catch(() => {
                if (!abort.signal.aborted) fail(true)
            })
        return () => {
            abort.abort()
            if (local) URL.revokeObjectURL(local)
        }
    }, [url, mime])
    if (error) return <p role="alert">Falha ao abrir. Feche e tente novamente.</p>
    if (data === undefined) return <p>Carregando…</p>
    if (data instanceof Blob) return <PdfViewer blob={data} zoom={zoom} />
    return mime === "text/plain" ? (
        <pre className="whitespace-pre-wrap break-words" style={{ fontSize: zoom + "%" }}>
            {data}
        </pre>
    ) : (
        <img alt="Material" src={data} className="max-w-none" style={{ width: zoom + "%" }} />
    )
}

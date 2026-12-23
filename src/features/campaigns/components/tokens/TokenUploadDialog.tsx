import { useState, useRef, useEffect, useId } from "react"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { Loader2, Upload } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/opex/button"
import { cn } from "@/core/utils"
import { WindowError } from "../window"
import type { ApiResponse } from "@/lib/types/api"
import type { Origin } from "../../tokens/schema"
export function TokenUploadDialog({ campaignId, choose }: { campaignId: string; choose: (o: Origin, image?: string) => void }) {
    const hint = useId()
    const request = useRef<AbortController | null>(null)
    const [pending, retain] = useState<{ origin: Origin; file: File }>()
    useEffect(() => () => request.current?.abort(), [])
    const [busy, set] = useState(false),
        [error, fail] = useState("")
    async function upload(file: File) {
        const abort = new AbortController()
        request.current = abort
        set(true)
        fail("")
        try {
            const path = `/campaigns/${campaignId}/media`
            const { id: mediaId } = unwrapApi(
                (
                    await api.post<ApiResponse<{ id: string }>>(path, file, {
                        params: { name: file.name.slice(0, 120) },
                        signal: abort.signal,
                        headers: { "Content-Type": file.type, "X-Operation": randomId() },
                    })
                ).data,
            )
            const { id } = unwrapApi(
                (await api.post<ApiResponse<{ id: string }>>(`${path}/${mediaId}/token-asset`, null, { signal: abort.signal })).data,
            )
            if (abort.signal.aborted) return
            const origin: Origin = { kind: "image", assetId: id, name: file.name.slice(0, 120) }
            retain({ origin, file })
        } catch (e) {
            if (!abort.signal.aborted) fail(apiErrorMessage(e, "Falha ao enviar a imagem."))
        } finally {
            if (!abort.signal.aborted) set(false)
        }
    }
    if (pending)
        return (
            <div className="grid gap-2">
                <Button
                    type="button"
                    size="sm"
                    className="min-w-0"
                    title={pending.origin.name}
                    onClick={() => choose(pending.origin, URL.createObjectURL(pending.file))}
                >
                    <span className="truncate">Posicionar na mesa · {pending.origin.name}</span>
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => retain(undefined)}>
                    Cancelar
                </Button>
            </div>
        )
    return (
        <div className="space-y-2">
            <label
                aria-disabled={busy}
                className={cn(
                    buttonVariants({ size: "sm" }),
                    "w-full cursor-pointer focus-within:ring-2 focus-within:ring-ring aria-disabled:cursor-progress aria-disabled:opacity-60",
                )}
            >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
                {busy ? "Enviando…" : "Enviar imagem"}
                <input
                    type="file"
                    aria-describedby={hint}
                    className="sr-only"
                    disabled={busy}
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) void upload(file)
                        e.target.value = ""
                    }}
                />
            </label>
            <p id={hint} className="text-xs text-muted-foreground">PNG, JPEG, WebP ou GIF · até 10 MiB</p>
            <WindowError>{error}</WindowError>
        </div>
    )
}

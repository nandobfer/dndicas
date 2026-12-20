import { useState, useRef, useEffect } from "react"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { Button } from "@/components/ui/opex/button"
import type { ApiResponse } from "@/lib/types/api"
import type { Origin } from "../../tokens/schema"
export function TokenUploadDialog({ campaignId, choose }: { campaignId: string; choose: (o: Origin, image?: string) => void }) {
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
            <>
                <Button onClick={() => choose(pending.origin, URL.createObjectURL(pending.file))}>
                    Posicionar na mesa · {pending.origin.name}
                </Button>
                <Button variant="ghost" onClick={() => retain(undefined)}>
                    Cancelar
                </Button>
            </>
        )
    return (
        <label className="block space-y-2">
            {busy ? "Enviando…" : "PNG, JPEG, WebP ou GIF · até 10 MiB"}
            <input
                type="file"
                className="block w-full file:rounded-lg file:bg-primary file:p-2 file:text-primary-foreground"
                disabled={busy}
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void upload(file)
                    e.target.value = ""
                }}
            />
            {error && <span role="alert">{error}</span>}
        </label>
    )
}

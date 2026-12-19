import { useEffect, useState } from "react"
import { CampaignFormDialog } from "@/features/campaign-shared/components/CampaignFormDialog"
import { Input } from "@/components/ui/opex/input"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { randomId } from "@/lib/random-id"
import { maxBytes, type MapItem, type Dimensions } from "../../maps/schema"
import type { SaveMap } from "../../hooks/useCampaignMaps"
export function MapUploadDialog({
    map,
    save,
    busy,
    cancel,
    close,
    done,
}: {
    map?: MapItem
    save: SaveMap
    busy: boolean
    cancel: () => void
    close: () => void
    done: (map: MapItem) => void
}) {
    const [file, set] = useState<File>(),
        [url, preview] = useState(""),
        [dim, measure] = useState<Dimensions>(),
        [reuse, keep] = useState(true),
        [name, rename] = useState(map?.name ?? ""),
        [error, fail] = useState(""),
        [operation, reset] = useState(randomId),
        [progress, update] = useState(0)
    useEffect(() => {
        if (url) return () => URL.revokeObjectURL(url)
    }, [url])
    const compatible = !!map && !!dim && map.width * dim.height === map.height * dim.width
    function choose(f?: File) {
        if (!f || busy) return
        measure(undefined)
        preview("")
        fail("")
        set(undefined)
        reset(randomId())
        if (!["image/jpeg", "image/png", "image/webp"].includes(f.type) || f.size > maxBytes || !f.size)
            return fail("Escolha PNG, JPEG ou WebP de até 32 MiB.")
        set(f)
        preview(URL.createObjectURL(f))
        if (!map) rename(f.name.replace(/\.[^.]+$/, "").slice(0, 120))
    }
    return (
        <CampaignFormDialog
            open
            title={map ? "Substituir imagem" : "Enviar mapa"}
            description="PNG, JPEG ou WebP estático · até 32 MiB, 8.192 px por lado e 32 MP."
            onOpenChange={() => {
                if (!busy) close()
            }}
            onSubmit={(e) => {
                e.preventDefault()
                if (!file || busy || !dim || !name.trim()) return
                fail("")
                update(0)
                void save({ map, action: map ? "replace" : "create", operation, name, file, reuse: compatible && reuse, progress: update })
                    .then(done)
                    .catch((err) => fail(err.message))
            }}
        >
            <fieldset disabled={busy} className="space-y-3">
                <div className="flex gap-2">
                    {map && (
                        <figure className="w-1/2 text-xs">
                            {/* eslint-disable-next-line @next/next/no-img-element -- A miniatura exige a sessão do mestre. */}
                            <img className="h-32 w-full object-contain" src={map.thumbnail} alt="Imagem atual" />
                            Atual · {map.width} × {map.height}
                        </figure>
                    )}
                    <label
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                            e.preventDefault()
                            choose(e.dataTransfer.files[0])
                        }}
                        className="grid min-h-36 flex-1 cursor-pointer place-items-center rounded-xl border border-dashed border-primary/60 p-3 text-center text-xs hover:bg-primary/10 focus-within:ring"
                    >
                        <input
                            aria-label="Arquivo do mapa"
                            className="sr-only"
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => {
                                choose(e.target.files?.[0])
                                e.target.value = ""
                            }}
                        />
                        {url && (
                            // eslint-disable-next-line @next/next/no-img-element -- Prévia local via URL de Blob.
                            <img
                                key={url}
                                className="max-h-32 object-contain"
                                src={url}
                                alt="Nova imagem"
                                onError={() => fail("Não foi possível abrir a imagem.")}
                                onLoad={({ currentTarget: i }) => {
                                    if (i.naturalWidth > 8192 || i.naturalHeight > 8192 || i.naturalWidth * i.naturalHeight > 32000000)
                                        fail("Resolução acima do limite.")
                                    else measure({ width: i.naturalWidth, height: i.naturalHeight })
                                }}
                            />
                        )}
                        {file && dim
                            ? `${dim.width} × ${dim.height} · ${file.type} · ${(file.size / 1048576).toFixed(2)} MiB`
                            : "Arraste ou escolha um arquivo"}
                    </label>
                </div>
                <label>
                    Nome do mapa
                    <Input
                        maxLength={120}
                        value={name}
                        onChange={(e) => {
                            rename(e.target.value)
                            reset(randomId())
                        }}
                    />
                </label>
                {map &&
                    dim &&
                    (compatible ? (
                        <label className="flex items-center gap-2">
                            <Checkbox
                                checked={reuse}
                                onCheckedChange={(v) => {
                                    keep(v === true)
                                    reset(randomId())
                                }}
                            />
                            Ajustar grade proporcionalmente
                        </label>
                    ) : (
                        <p role="alert">A proporção mudou. Recalibre a nova imagem. A versão anterior será preservada.</p>
                    ))}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            {busy && <progress max={100} value={progress} />}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={busy ? cancel : close}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={busy || !dim || !name.trim()}>
                    {busy ? "Enviando…" : map ? "Confirmar substituição" : "Enviar"}
                </Button>
            </div>
        </CampaignFormDialog>
    )
}

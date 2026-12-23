import { useEffect, useRef, useState } from "react"
import { CampaignFormDialog } from "@/features/campaign-shared/components/CampaignFormDialog"
import { Input } from "@/components/ui/opex/input"
import { Button } from "@/components/ui/opex/button"
import { Slider } from "@/components/ui/opex/slider"
import { Checkbox } from "@/core/ui/checkbox"
import { randomId } from "@/lib/random-id"
import { maxBytes, VIDEO_HINT, VIDEO_LIMITS, VIDEO_TYPES, type MapItem, type Dimensions } from "../../maps/schema"
import { isVideo, type SaveMap } from "../../hooks/useCampaignMaps"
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
        [progress, update] = useState(0),
        [duration, last] = useState(0),
        [poster, pick] = useState(0)
    const clip = useRef<HTMLVideoElement>(null),
        moving = isVideo(file)
    // Sem `seeked` na abertura, alguns navegadores mostram um quadro preto.
    useEffect(() => {
        if (clip.current && duration) clip.current.currentTime = Math.min(poster, duration - 1) / 1000
    }, [poster, duration])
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
        last(0)
        pick(0)
        if (isVideo(f) ? f.size > VIDEO_LIMITS.bytes : !["image/jpeg", "image/png", "image/webp"].includes(f.type) || f.size > maxBytes)
            return fail(`Escolha PNG, JPEG ou WebP de até 32 MiB, ou ${VIDEO_HINT}`)
        if (!f.size) return fail("O arquivo está vazio.")
        set(f)
        preview(URL.createObjectURL(f))
        if (!map) rename(f.name.replace(/\.[^.]+$/, "").slice(0, 120))
    }
    return (
        <CampaignFormDialog
            open
            title={map ? "Substituir arquivo do mapa" : "Enviar mapa"}
            description={`Imagem PNG, JPEG ou WebP de até 32 MiB, 8.192 px por lado e 32 MP. Vídeo ${VIDEO_HINT} O áudio é removido.`}
            onOpenChange={() => {
                if (!busy) close()
            }}
            onSubmit={(e) => {
                e.preventDefault()
                if (!file || busy || !dim || !name.trim()) return
                fail("")
                update(0)
                void save({ map, action: map ? "replace" : "create", operation, name, file, reuse: compatible && reuse, poster, progress: update })
                    .then(done)
                    .catch((err) => fail(err.message))
            }}
        >
            <fieldset disabled={busy} className="space-y-3">
                <div className="flex gap-2">
                    {map && (
                        <figure className="w-1/2 text-xs">
                            {/* eslint-disable-next-line @next/next/no-img-element -- A miniatura exige a sessão do mestre. */}
                            <img className="h-32 w-full object-contain" src={map.thumbnail} alt="Mapa atual" />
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
                            accept={["image/png", "image/jpeg", "image/webp", ...VIDEO_TYPES].join(",")}
                            onChange={(e) => {
                                choose(e.target.files?.[0])
                                e.target.value = ""
                            }}
                        />
                        {url && moving && (
                            <video
                                key={url}
                                ref={clip}
                                className="max-h-32 object-contain"
                                src={url}
                                muted
                                playsInline
                                preload="auto"
                                aria-label="Quadro escolhido do vídeo"
                                onError={() => fail("Este navegador não conseguiu abrir o vídeo. Use MP4 (H.264) ou WebM (VP8/VP9).")}
                                onLoadedMetadata={({ currentTarget: v }) => {
                                    const ms = v.duration * 1000
                                    if (!v.videoWidth) return fail("Não foi possível abrir o vídeo.")
                                    if (v.videoWidth > VIDEO_LIMITS.side || v.videoHeight > VIDEO_LIMITS.side)
                                        return fail(`Resolução acima do limite. Vídeo: ${VIDEO_HINT}`)
                                    // Alguns WebM não informam a duração: o servidor confere.
                                    if (Number.isFinite(ms)) {
                                        if (ms > VIDEO_LIMITS.ms) return fail("O vídeo passa de 5 minutos.")
                                        last(Math.floor(ms))
                                    }
                                    measure({ width: v.videoWidth, height: v.videoHeight })
                                }}
                            />
                        )}
                        {url && !moving && (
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
                {moving && duration > 0 && (
                    <div className="space-y-1 text-sm">
                        Imagem estática em {(poster / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s
                        <Slider
                            aria-label="Instante da imagem estática"
                            value={poster}
                            min={0}
                            max={duration}
                            step={100}
                            disabled={busy}
                            formatValue={(v) => `${(v / 1000).toFixed(1)} segundos`}
                            onChange={(v) => {
                                pick(v)
                                reset(randomId())
                            }}
                        />
                        <p className="text-xs text-muted-foreground">
                            Aparece quando o vídeo não abre e para quem prefere menos movimento. Também é usada nas miniaturas e na IA.
                        </p>
                    </div>
                )}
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
                        <p role="alert">A proporção mudou. Recalibre o novo mapa. A versão anterior será preservada.</p>
                    ))}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            {busy && <progress max={100} value={progress} />}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={busy ? cancel : close}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={busy || !dim || !name.trim()}>
                    {busy ? (moving && progress >= 100 ? "Preparando o vídeo…" : "Enviando…") : map ? "Confirmar substituição" : "Enviar"}
                </Button>
            </div>
        </CampaignFormDialog>
    )
}

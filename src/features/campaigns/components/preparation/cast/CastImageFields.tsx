"use client"

import { useId, useState } from "react"
import { ImageIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { SearchInput } from "@/components/ui/search-input"
import { cn } from "@/lib/utils"
import { withBasePath } from "@/lib/base-path"
import { IMAGE_KIND_LABELS, type ImageKind } from "../../../cast/constants"
import { isLinked } from "../../../cast/view"
import { useMedia } from "../../../hooks/useCampaignMedia"
import type { Material } from "../../../media/schema"
import type { Campaign } from "../../../types"
import { Portrait } from "./CastCard"
import { Choice, Part, type PartProps } from "./cast-ui"

const DETAILS: Partial<Record<ImageKind, string>> = { generate: "Gasta uma geração da cota. Um grupo usa a mesma imagem.", catalog: "A da criatura escolhida", library: "Uma imagem que já está na campanha" }

export function CastImageFields({ campaign, member, editable, busy, save, onPrepare }: PartProps) {
    const id = useId()
    const { image, sheet } = member
    const [kind, setKind] = useState<ImageKind>(image.kind)
    const [assetId, setAssetId] = useState(image.assetId)
    const [prompt, setPrompt] = useState(image.prompt)
    if (isLinked(member)) return <p>Esta ficha é usada com o retrato que já tem. Para trocar, abra NPCs.</p>
    const kinds: ImageKind[] = ["none", ...(image.kind === "attachment" ? (["attachment"] as const) : []), ...(sheet.choice && "id" in sheet.choice ? (["catalog"] as const) : []), "library", "generate"]
    const picked = kind === "library" || kind === "attachment" ? assetId : null
    const changed = kind !== image.kind || picked !== image.assetId || (kind === "generate" && prompt !== image.prompt)
    const disabled = !editable || busy
    const applied = member.sheets.some((row) => row.state === "ready")
    const store = () => save({ image: { kind, assetId: picked, prompt: kind === "generate" ? prompt.trim() : "" } })
    return (
        <Part title="Imagem" hint="Um retrato que você trocou na ficha nunca é substituído.">
            <div role="radiogroup" aria-label="De onde vem a imagem" className="space-y-1.5">
                {kinds.map((value) => (
                    <Choice key={value} checked={kind === value} disabled={disabled} title={IMAGE_KIND_LABELS[value]} detail={DETAILS[value]} onChoose={() => { setKind(value); setAssetId(value === image.kind ? image.assetId : null) }} />
                ))}
            </div>
            {image.url && picked === image.assetId && picked && <Portrait src={image.url} name={member.name} className="size-24" />}
            {kind === "library" && editable && <Images campaign={campaign} value={assetId} onPick={setAssetId} />}
            {kind === "generate" && (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>
                        Como deve ser <span className="font-normal text-white/50">(opcional)</span>
                    </Label>
                    <Textarea id={id} rows={3} maxLength={2000} value={prompt} disabled={disabled} placeholder="Sem descrição, vale o que a ficha diz da aparência." onChange={(event) => setPrompt(event.target.value)} />
                </div>
            )}
            {image.failure && <p className="text-xs text-red-200">{image.failure}</p>}
            {editable && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy || !changed || (kind === "library" && !assetId)} onClick={() => void store()}>
                        Salvar imagem
                    </Button>
                    {!changed && kind !== "none" && applied && (image.state !== "ready" || kind === "generate") && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => onPrepare(kind === "generate" ? "generate" : "existing")}>
                            {image.state === "failed" ? "Tentar de novo…" : "Aplicar às fichas…"}
                        </Button>
                    )}
                </div>
            )}
        </Part>
    )
}

/** Imagens da biblioteca da campanha. Enviar uma nova é na área Biblioteca. */
function Images({ campaign, value, onPick }: { campaign: Campaign; value: string | null; onPick: (id: string) => void }) {
    const [q, setQ] = useState("")
    const { data, error, stale } = useMedia<{ items: Material[]; more: boolean }>(campaign, `?${new URLSearchParams({ section: "all", q, kind: "image", origin: "all", sort: "desc", page: "1" })}`, 30000, { keep: "cast" })
    return (
        <div className="space-y-2">
            <SearchInput value={q} onChange={setQ} isLoading={stale} placeholder="Buscar imagem pelo nome…" />
            {error ? (
                <p className="text-xs text-amber-200">Não foi possível abrir a biblioteca agora.</p>
            ) : !data ? (
                <p role="status" className="text-xs text-white/60">Carregando as imagens…</p>
            ) : data.items.length ? (
                <ul aria-label="Imagens da campanha" className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-2 overflow-y-auto">
                    {data.items.map((item) => (
                        <li key={item.id}>
                            <button type="button" aria-pressed={value === item.id} title={item.name} onClick={() => onPick(item.id)} className={cn("block w-full overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-2 focus-visible:ring-primary/60", value === item.id ? "border-primary" : "border-transparent hover:border-white/30")}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={withBasePath(`/api/campaigns/${campaign.id}/media/${item.id}/file`)} alt={item.name} loading="lazy" className="aspect-square w-full object-cover" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="flex items-center gap-2 text-xs text-white/60">
                    <ImageIcon className="size-4" aria-hidden /> Nenhuma imagem encontrada. Envie uma na área Biblioteca.
                </p>
            )}
            {data?.more && <p className="text-xs text-white/60">Há mais imagens. Busque pelo nome.</p>}
        </div>
    )
}

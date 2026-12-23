"use client"

import { useState } from "react"
import { Upload } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { SearchInput } from "@/components/ui/search-input"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/lib/utils"
import type { MapItem } from "../../maps/schema"
import type { Campaign } from "../../types"
import { useCampaignMaps } from "../../hooks/useCampaignMaps"
import { MapUploadDialog } from "../maps/MapUploadDialog"

/** Escolhe um mapa da biblioteca ou envia um novo. */
export function MapChoice({ campaign, value, onChange }: { campaign: Campaign; value: string | null; onChange: (map: MapItem) => void }) {
    const lib = useCampaignMaps(campaign, false)
    const [uploading, upload] = useState(false)
    const { data } = lib.list
    const items = data?.items ?? []
    return (
        <div role="group" aria-label="Mapa" className="space-y-2">
            <div className="flex flex-wrap gap-2">
                <div className="min-w-40 flex-1">
                    <SearchInput placeholder="Buscar mapa" aria-label="Buscar mapa" maxLength={120} value={lib.q} onChange={lib.search} debounceMs={300} />
                </div>
                <Button type="button" variant="outline" disabled={lib.busy || lib.list.isError} onClick={() => upload(true)}>
                    <Upload aria-hidden /> Enviar mapa
                </Button>
            </div>
            {lib.list.isError && !data ? (
                <p role="alert" className="text-sm text-white/70">
                    Não foi possível carregar os mapas.{" "}
                    <button type="button" className="text-primary underline" onClick={() => void lib.list.refetch()}>
                        Tentar de novo
                    </button>
                </p>
            ) : (
                <ul className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3" aria-busy={lib.list.isPending || undefined}>
                    {lib.list.isPending && [0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-xl bg-white/[0.07]" />)}
                    {data && !items.length && <li className="col-span-full py-4 text-center text-sm text-white/60">{lib.q ? "Nenhum mapa com este nome." : "Nenhum mapa na biblioteca. Envie o primeiro."}</li>}
                    {items.map((map) => (
                        <li key={map.id}>
                            <button type="button" aria-pressed={map.id === value} onClick={() => onChange(map)} className={cn("w-full overflow-hidden rounded-xl border text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary", map.id === value ? "border-primary ring-1 ring-primary" : "border-white/10 hover:border-white/30")}>
                                {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada */}
                                <img src={map.thumbnail} alt="" loading="lazy" className="h-20 w-full bg-black/40 object-cover" />
                                <span className="block truncate px-2 py-1 text-xs text-white/85">{map.name}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {data && data.total > items.length && <p className="text-xs text-white/50">Mostrando {items.length} de {data.total}. Use a busca para achar os outros.</p>}
            {uploading && (
                <MapUploadDialog
                    save={lib.save}
                    busy={lib.busy}
                    cancel={lib.cancel}
                    close={() => upload(false)}
                    done={(map) => {
                        upload(false)
                        onChange(map)
                    }}
                />
            )}
        </div>
    )
}

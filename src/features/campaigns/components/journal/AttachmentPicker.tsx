"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Check, Loader2, X } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { useDebounce } from "@/core/hooks/useDebounce"
import { cn } from "@/lib/utils"
import { readMedia } from "../../hooks/useCampaignMedia"
import type { Material } from "../../media/schema"
import { JOURNAL_LIMITS } from "../../journal/constants"

const mediaRoot = (campaignId: string) => `/api/campaigns/${campaignId}/media`

/** Anexos de uma entrada: imagens já na biblioteca da campanha (o envio e a geração continuam na Biblioteca). */
export function AttachmentPicker({ campaignId, value, onChange }: { campaignId: string; value: string[]; onChange: (ids: string[]) => void }) {
    const [term, setTerm] = useState("")
    const q = useDebounce(term.trim(), 300)
    const params = new URLSearchParams({ section: "all", q, kind: "image", origin: "all", sort: "desc", page: "1" })
    const list = useQuery({
        queryKey: ["campaigns", campaignId, "journal-attachments", q],
        queryFn: ({ signal }) => readMedia<{ items: Material[]; more: boolean }>(`${mediaRoot(campaignId)}?${params}`, signal),
        staleTime: 15_000,
        retry: false,
    })
    const toggle = (id: string) => onChange(value.includes(id) ? value.filter((item) => item !== id) : value.length >= JOURNAL_LIMITS.attachments ? value : [...value, id])
    return (
        <div className="space-y-2" data-testid="journal-attachment-picker">
            {value.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Anexos escolhidos">
                    {value.map((id) => (
                        <li key={id} className="relative size-14 overflow-hidden rounded-md border border-white/15">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`${mediaRoot(campaignId)}/${id}/thumbnail`} alt="" className="size-full object-cover" />
                            <button type="button" onClick={() => toggle(id)} className="absolute right-0.5 top-0.5 rounded-full bg-black/70 p-0.5" aria-label="Remover anexo">
                                <X className="h-3 w-3" aria-hidden />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Buscar imagem na biblioteca…" aria-label="Buscar imagem na biblioteca" maxLength={JOURNAL_LIMITS.queryMax} />
            {list.isLoading && <Loader2 className="h-4 w-4 animate-spin text-white/50" aria-label="Carregando imagens" />}
            {list.isError && <p className="text-xs text-destructive">Não foi possível carregar a biblioteca da campanha.</p>}
            {list.data && list.data.items.length === 0 && <p className="text-xs text-white/50">Nenhuma imagem na biblioteca. Envie ou gere imagens pela Biblioteca da campanha.</p>}
            {list.data && list.data.items.length > 0 && (
                <ul className="grid max-h-44 grid-cols-4 gap-2 overflow-auto sm:grid-cols-6" aria-label="Imagens da biblioteca">
                    {list.data.items.map((item) => {
                        const selected = value.includes(item.id)
                        return (
                            <li key={item.id}>
                                <button type="button" onClick={() => toggle(item.id)} aria-pressed={selected} aria-label={item.name} className={cn("relative block aspect-square w-full overflow-hidden rounded-md border", selected ? "border-primary ring-2 ring-primary/60" : "border-white/10")}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={`${mediaRoot(campaignId)}/${item.id}/thumbnail`} alt="" loading="lazy" className="size-full object-cover" />
                                    {selected && <Check className="absolute right-1 top-1 h-4 w-4 rounded-full bg-primary p-0.5 text-primary-foreground" aria-hidden />}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}

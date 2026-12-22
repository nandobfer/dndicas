"use client"

import { useState } from "react"
import { ArrowDown, ArrowUp, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { cn } from "@/lib/utils"
import { JOURNAL_LIMITS } from "../../../journal/constants"
import type { EmbedItem } from "../../../journal/markdown-doc"
import type { JournalMentionDto } from "../../../journal/types"
import { AttachmentPicker } from "../AttachmentPicker"
import type { EmbedValue } from "./BlockNodes"
import { useMentionChoices, type MentionChoice } from "./mention-choices"
import { MentionOption, OPTION, SearchFailure } from "./MentionOption"

function MentionPicker({ campaignId, chosen, onPick }: { campaignId: string; chosen: readonly string[]; onPick: (choice: MentionChoice) => void }) {
    const [term, setTerm] = useState("")
    const { campaign, catalog, query } = useMentionChoices(campaignId, term)
    const pending = campaign.stale || catalog.stale || campaign.loading || catalog.loading
    // Enquanto a busca não alcança o termo digitado, as opções do termo anterior aparecem, mas não podem ser escolhidas.
    const choices = [campaign, catalog].flatMap(({ choices: found, stale }) => found.flatMap((choice) => (chosen.includes(choice.href) ? [] : { choice, stale })))
    return (
        <div className="space-y-1">
            <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Buscar na campanha e no catálogo…" aria-label="Buscar na campanha e no catálogo" maxLength={JOURNAL_LIMITS.queryMax} />
            {campaign.error && <SearchFailure onRetry={campaign.retry}>A busca na campanha falhou.</SearchFailure>}
            {catalog.error && <SearchFailure onRetry={catalog.retry}>A busca no catálogo falhou.</SearchFailure>}
            <ul className="max-h-60 overflow-auto rounded-lg border border-white/10 p-1 glass-scrollbar" aria-label="Resultados" aria-busy={pending}>
                {choices.map(({ choice, stale }) => (
                    <li key={choice.href}>
                        <button type="button" aria-disabled={stale || undefined} className={cn(OPTION, "hover:bg-white/[0.07]", stale && "cursor-progress opacity-50")} onClick={() => !stale && onPick(choice)}>
                            <MentionOption choice={choice} />
                        </button>
                    </li>
                ))}
                {!choices.length && <li className="px-2 py-1.5 text-xs text-white/50">{pending ? "Buscando…" : query ? "Nada encontrado com este nome." : "Digite para buscar."}</li>}
            </ul>
        </div>
    )
}

const TEXTS = {
    imagem: { title: "Imagens", description: "Escolha imagens da biblioteca da campanha. Mais de uma vira galeria." },
    galeria: { title: "Imagens", description: "Escolha imagens da biblioteca da campanha. Mais de uma vira galeria." },
    cartoes: { title: "Cartões", description: "Entidades mostradas lado a lado, com retrato, tipo e situação." },
    ficha: { title: "Ficha", description: "Mostra os detalhes de uma entidade dentro do texto." },
}

/** Conteúdo de um bloco visual: o que aparece, em que ordem e com que legenda. */
export function EmbedDialog({ campaignId, value, onApply, onMention, onCatalogImage, onClose }: { campaignId: string; value: EmbedValue; onApply: (value: EmbedValue) => void; onMention: (mention: JournalMentionDto) => void; onCatalogImage: (href: string, image: string) => void; onClose: () => void }) {
    const [title, setTitle] = useState(value.title)
    const [items, setItems] = useState<EmbedItem[]>(value.items)
    const images = value.kind === "imagem" || value.kind === "galeria"
    const move = (index: number, step: number) =>
        setItems((current) => {
            const next = [...current]
            const [item] = next.splice(index, 1)
            next.splice(index + step, 0, item!)
            return next
        })
    const pick = (choice: MentionChoice) => {
        if (choice.mention) onMention(choice.mention)
        if (choice.image) onCatalogImage(choice.href, choice.image)
        const item = { ref: choice.href, label: choice.label }
        setItems((current) => (value.kind === "ficha" ? [item] : [...current, item]))
    }
    const apply = () => {
        // Uma imagem só, sem título, é uma imagem comum do texto.
        const kind = images ? (items.length === 1 && !title.trim() ? "imagem" : "galeria") : value.kind
        onApply({ kind, title: title.trim(), items: items.map((item) => ({ ref: item.ref, label: item.label.trim() })) })
        onClose()
    }
    const { title: heading, description } = TEXTS[value.kind]
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg" className="max-h-[90dvh]" bodyClassName="space-y-4" data-testid="journal-embed-dialog">
                <GlassModalTitle>{heading}</GlassModalTitle>
                <GlassModalDescription>{description}</GlassModalDescription>
                <div className="space-y-1">
                    <Label htmlFor="journal-embed-title">Título (opcional)</Label>
                    <Input id="journal-embed-title" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
                </div>
                {items.length > 0 && (
                    <ol className="space-y-1.5" aria-label="Escolhidos">
                        {items.map((item, index) => (
                            <li key={`${item.ref}-${index}`} className="flex items-center gap-2">
                                {images ? (
                                    <>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={`/api/campaigns/${campaignId}/media/${item.ref}/thumbnail`} alt="" className="size-10 shrink-0 rounded-md object-cover" />
                                        <Input className="h-8 min-w-0 flex-1" placeholder="Legenda" aria-label={`Legenda da imagem ${index + 1}`} value={item.label} maxLength={200} onChange={(event) => setItems((current) => current.map((other, i) => (i === index ? { ...other, label: event.target.value } : other)))} />
                                    </>
                                ) : (
                                    <span className="min-w-0 flex-1 break-words text-sm">{item.label}</span>
                                )}
                                {items.length > 1 && (
                                    <>
                                        <Button type="button" size="icon" variant="ghost" disabled={!index} onClick={() => move(index, -1)} aria-label={`Subir item ${index + 1}`}>
                                            <ArrowUp aria-hidden />
                                        </Button>
                                        <Button type="button" size="icon" variant="ghost" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label={`Descer item ${index + 1}`}>
                                            <ArrowDown aria-hidden />
                                        </Button>
                                    </>
                                )}
                                <Button type="button" size="icon" variant="ghost" onClick={() => setItems((current) => current.filter((_, i) => i !== index))} aria-label={`Tirar item ${index + 1}`}>
                                    <X aria-hidden />
                                </Button>
                            </li>
                        ))}
                    </ol>
                )}
                {images ? (
                    <AttachmentPicker campaignId={campaignId} value={items.map((item) => item.ref)} onChange={(ids) => setItems((current) => ids.map((id) => current.find((item) => item.ref === id) ?? { ref: id, label: "" }))} />
                ) : (
                    <MentionPicker campaignId={campaignId} chosen={items.map((item) => item.ref)} onPick={pick} />
                )}
                <GlassModalFooter>
                    <Button type="button" variant="ghost" onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button type="button" onClick={apply} disabled={!items.length}>
                        Usar no texto
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

"use client"

import { useId, useState } from "react"
import { ImageOff, Images, Loader2, RotateCcw, Sparkles } from "lucide-react"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import type { AnalysisItem, AnalysisStage, SceneReference, SessionAnalysis } from "../../analysis/types"
import { analysisImageUrl, useAnalysisImage, useSceneOptions, type SceneInput } from "../../hooks/useSessionAnalysis"
import type { Campaign } from "../../types"
import { AttachmentPicker } from "../journal/AttachmentPicker"
import { WindowBox } from "../recordings/History"
import { stateText } from "./AnalysisProgress"
import { EvidenceList, ItemBadges } from "./AnalysisSections"

const referenceKinds: Record<SceneReference["kind"], string> = { character: "Personagem", npc: "NPC", location: "Local" }
type Command = ReturnType<typeof useAnalysisImage>
type Open = { kind: "view" | "generate" | "library"; id: string }

/** Destaques da sessão com as ilustrações. O jogador só recebe os publicados; os pedidos são do mestre. */
export function AnalysisGallery({ c, analysis: a, items, editable }: { c: Campaign; analysis: SessionAnalysis; items: AnalysisItem[]; editable: boolean }) {
    const command = useAnalysisImage(c, a.recordingId)
    const [open, setOpen] = useState<Open | null>(null)
    const target = open && items.find((item) => item.id === open.id)
    const close = () => setOpen(null)
    return (
        <>
            <ul className="grid gap-4 md:grid-cols-2" aria-label="Destaques da sessão">
                {items.map((item) => (
                    <li key={item.id}>
                        <Highlight
                            c={c}
                            rid={a.recordingId}
                            item={item}
                            startedAt={a.startedAt}
                            stage={a.stages?.find((s) => s.key === `image:${item.id}`)}
                            editable={editable && !!item.review && item.review.status !== "rejected"}
                            command={command}
                            open={(kind) => setOpen({ kind, id: item.id })}
                        />
                    </li>
                ))}
            </ul>
            {open?.kind === "view" && target?.image && (
                <WindowBox title={target.content.title ?? "Ilustração"} close={close}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={analysisImageUrl(c, a.recordingId, target.id, target.image.assetId)} alt={target.content.title ?? "Ilustração da sessão"} className="w-full rounded-lg" />
                </WindowBox>
            )}
            {open?.kind === "generate" && target && <SceneForm c={c} rid={a.recordingId} item={target} command={command} close={close} />}
            {open?.kind === "library" && target && <LibraryChoice c={c} item={target} command={command} close={close} />}
        </>
    )
}

function Highlight({ c, rid, item, startedAt, stage, editable, command, open }: { c: Campaign; rid: string; item: AnalysisItem; startedAt: number; stage?: AnalysisStage; editable: boolean; command: Command; open: (kind: Open["kind"]) => void }) {
    const busy = stage?.state === "pending" && stage.code !== "quota"
    return (
        <GlassCard className="flex h-full flex-col gap-3 p-4" data-testid={`analysis-highlight-${item.id}`}>
            {item.image ? (
                <button type="button" className="overflow-hidden rounded-lg border border-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={() => open("view")} aria-label={`Ampliar: ${item.content.title ?? "ilustração"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={analysisImageUrl(c, rid, item.id, item.image.assetId, true)} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                </button>
            ) : (
                <div className="grid aspect-video place-items-center rounded-lg border border-dashed border-white/15 text-muted-foreground">
                    {busy ? <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden /> : <ImageOff className="h-6 w-6" aria-hidden />}
                </div>
            )}
            <h3 className="font-semibold">{item.content.title}</h3>
            <ItemBadges item={item} />
            <JournalText>{item.content.text ?? ""}</JournalText>
            <EvidenceList item={item} startedAt={startedAt} />
            {stage && stage.state !== "done" && (
                <p role="status" className="text-xs text-amber-300">
                    {busy ? "Gerando ilustração…" : stateText(stage)}
                </p>
            )}
            {editable && (
                <div className="mt-auto flex flex-wrap gap-2">
                    {stage?.state === "failed" && (
                        <Button size="sm" disabled={command.pending} onClick={() => command.send(item, { kind: "retry" })}>
                            <RotateCcw /> Tentar de novo
                        </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={command.pending || busy} onClick={() => open("generate")}>
                        <Sparkles /> {item.image ? "Gerar outra" : "Gerar imagem"}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={command.pending} onClick={() => open("library")}>
                        <Images /> Escolher da biblioteca
                    </Button>
                </div>
            )}
        </GlassCard>
    )
}

function SceneForm({ c, rid, item, command, close }: { c: Campaign; rid: string; item: AnalysisItem; command: Command; close: () => void }) {
    const fieldId = useId()
    const { references, generator, loading, error } = useSceneOptions(c, rid)
    const [form, setForm] = useState<SceneInput>({ description: item.scene?.description || item.content.text || "", references: item.scene?.references ?? [], ratio: item.scene?.ratio ?? "16:9" })
    const ratios = generator?.ratios ?? []
    const ratio = ratios.includes(form.ratio) ? form.ratio : ratios[0]
    // Só segue no pedido o que ainda existe e o modelo atual aceita.
    const chosen = generator?.references ? form.references.filter((id) => references.some((r) => r.id === id)) : []
    const toggle = (id: string) => setForm({ ...form, references: chosen.includes(id) ? chosen.filter((r) => r !== id) : [...chosen, id] })
    return (
        <WindowBox title={`Ilustrar: ${item.content.title ?? "destaque"}`} close={close}>
            {loading ? (
                <p role="status">Verificando disponibilidade…</p>
            ) : error || !generator?.available || !ratio ? (
                <p role="status">Gerador indisponível. Escolha uma imagem da biblioteca.</p>
            ) : (
                <form
                    className="space-y-4"
                    onSubmit={(e) => {
                        e.preventDefault()
                        command.send(item, { kind: "generate", description: form.description.trim(), references: chosen, ratio }, close)
                    }}
                >
                    <div className="space-y-1.5">
                        <label htmlFor={fieldId}>Descrição da cena</label>
                        <Textarea id={fieldId} rows={5} maxLength={4000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                    </div>
                    <div role="group" aria-label="Proporção">
                        <GlassSelector
                            className="max-w-full flex-wrap"
                            value={ratio}
                            allowDeselect={false}
                            options={ratios.map((value) => ({ value, label: value, activeColor: "bg-primary" }))}
                            onChange={(value) => {
                                if (value && !Array.isArray(value)) setForm({ ...form, ratio: value as SceneInput["ratio"] })
                            }}
                        />
                    </div>
                    {!generator.references ? (
                        <p className="text-xs text-muted-foreground">O modelo atual aceita somente a descrição.</p>
                    ) : references.length > 0 ? (
                        <fieldset className="space-y-2">
                            <legend>Referências visuais ({chosen.length} de 6)</legend>
                            {references.map((r) => (
                                <div key={r.id} className="flex items-center gap-2">
                                    <Checkbox id={`${fieldId}-${r.id}`} checked={chosen.includes(r.id)} disabled={chosen.length >= 6 && !chosen.includes(r.id)} onCheckedChange={() => toggle(r.id)} />
                                    <label htmlFor={`${fieldId}-${r.id}`}>
                                        {r.name} <span className="text-xs text-muted-foreground">{referenceKinds[r.kind]}</span>
                                    </label>
                                </div>
                            ))}
                        </fieldset>
                    ) : (
                        <p className="text-xs text-muted-foreground">Nenhum retrato ou imagem de local disponível como referência.</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                        {generator.remaining ? `${generator.remaining} disponíveis hoje · cada geração usa uma imagem` : "Cota esgotada: o pedido fica aguardando a próxima liberação."}
                    </p>
                    <Button type="submit" disabled={command.pending || !form.description.trim()}>
                        Gerar ilustração
                    </Button>
                </form>
            )}
        </WindowBox>
    )
}

function LibraryChoice({ c, item, command, close }: { c: Campaign; item: AnalysisItem; command: Command; close: () => void }) {
    const [value, setValue] = useState<string[]>([])
    return (
        <WindowBox title={`Imagem de: ${item.content.title ?? "destaque"}`} close={close}>
            <AttachmentPicker campaignId={c.id} value={value} onChange={(ids) => setValue(ids.slice(-1))} />
            <Button disabled={command.pending || !value[0]} onClick={() => command.send(item, { kind: "library", assetId: value[0]! }, close)}>
                Usar esta imagem
            </Button>
        </WindowBox>
    )
}

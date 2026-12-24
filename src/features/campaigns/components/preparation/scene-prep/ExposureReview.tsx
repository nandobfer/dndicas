"use client"

import { useState } from "react"
import { EyeOff, Plus, ShieldAlert, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import { EXPOSURE_LABELS, EXPOSURES, FINDING_KINDS, FINDING_LABELS, PLACE_LIMITS, type Exposure, type FindingKind } from "../../../scene-prep/constants"
import { hiddenBy } from "../../../scene-prep/edit"
import type { Finding, ImageEdit, ReviewInput } from "../../../scene-prep/schema"

const TONES: Record<Exposure | "unchecked", string> = { master: "border-amber-400/40 text-amber-200", players: "border-emerald-400/40 text-emerald-200", unchecked: "border-white/20 text-white/70" }
export const ExposureChip = ({ exposure, className }: { exposure: Exposure | null | undefined; className?: string }) => <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", TONES[exposure ?? "unchecked"], className)}>{EXPOSURE_LABELS[exposure ?? "unchecked"]}</span>
export const EXPOSURE_OPTIONS = EXPOSURES.map((value) => ({ value, label: EXPOSURE_LABELS[value] }))

/** A decisão do mestre: o que está impresso na imagem e se ela pode ir aos jogadores. A IA só sugere. */
export function ExposureReview({ image, edit, exposure, findings, suggested, disabled, onCover, onConfirm }: { image: string; edit: ImageEdit | null; exposure: Exposure | null; findings: readonly Finding[]; suggested: readonly Finding[]; disabled: boolean; onCover: (areas: readonly Finding[]) => void; onConfirm: (input: ReviewInput) => void }) {
    const [choice, choose] = useState<Exposure | null>(exposure)
    const [rows, setRows] = useState<readonly Finding[]>(findings)
    const [kind, setKind] = useState<FindingKind>("label")
    const [text, setText] = useState("")
    const same = (a: Finding, b: Finding) => a.kind === b.kind && a.text === b.text
    const extra = suggested.filter((row) => !rows.some((known) => same(known, row)))
    const hidden = ({ area }: Finding) => (area && edit ? hiddenBy(area, edit) : null)
    const placed = rows.filter((row) => row.area && !hidden(row))
    const add = () => {
        if (!text.trim() || rows.length >= PLACE_LIMITS.findings) return
        setRows([...rows, { kind, text: text.trim(), area: null }])
        setText("")
    }
    return (
        <section aria-label="O que os jogadores podem ver" className="space-y-4">
            <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                Na mesa, o arquivo do mapa vai inteiro para o jogador. Números de sala, portas secretas e textos impressos podem ser vistos, mesmo no escuro ou atrás de paredes.
            </p>
            <div className="grid place-items-center rounded-xl bg-black/40 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada */}
                <img src={image} alt="Imagem pronta" className="max-h-[45dvh] max-w-full rounded object-contain" />
            </div>
            <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                    <h4 className="mr-auto text-sm font-medium text-white">Segredos impressos</h4>
                    {extra.length > 0 && (
                        <Button size="sm" variant="outline" disabled={disabled} onClick={() => setRows([...rows, ...extra].slice(0, PLACE_LIMITS.findings))}>
                            <Plus aria-hidden /> Somar sugestões da IA ({extra.length})
                        </Button>
                    )}
                    {placed.length > 1 && (
                        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onCover(placed)}>
                            <EyeOff aria-hidden /> Cobrir todos
                        </Button>
                    )}
                </div>
                {rows.length ? (
                    <ul className="space-y-1.5">
                        {rows.map((row, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 px-2 py-1.5 text-sm text-white/85">
                                <span className="text-xs text-white/50">{FINDING_LABELS[row.kind]}</span>
                                <span className="min-w-0 flex-1 basis-40 break-words">{row.text || "Sem texto"}</span>
                                {hidden(row) && <span className="text-xs text-emerald-200">{hidden(row) === "cover" ? "Coberto" : "Fora do recorte"}</span>}
                                {placed.includes(row) && (
                                    <Button size="sm" variant="ghost" disabled={disabled} aria-label={`Cobrir ${row.text || FINDING_LABELS[row.kind]}`} onClick={() => onCover([row])}>
                                        <EyeOff aria-hidden /> Cobrir
                                    </Button>
                                )}
                                <Button size="sm" variant="ghost" disabled={disabled} aria-label={`Tirar ${row.text || FINDING_LABELS[row.kind]} da lista`} onClick={() => setRows(rows.filter((other) => other !== row))}>
                                    <Trash2 aria-hidden />
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-white/60">Nada anotado. Olhe a imagem antes de decidir.</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <Select value={kind} onValueChange={(value) => setKind(value as FindingKind)} disabled={disabled}>
                        <SelectTrigger aria-label="Tipo do segredo" className="h-9 w-48">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {FINDING_KINDS.map((value) => (
                                <SelectItem key={value} value={value}>
                                    {FINDING_LABELS[value]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Input
                        aria-label="O que está impresso"
                        placeholder="Ex.: porta secreta na sala 4"
                        className="h-9 min-w-0 flex-1 basis-48"
                        maxLength={200}
                        value={text}
                        disabled={disabled}
                        onChange={(event) => setText(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            add()
                        }}
                    />
                    <Button size="sm" variant="outline" disabled={disabled || !text.trim() || rows.length >= PLACE_LIMITS.findings} onClick={add}>
                        <Plus aria-hidden /> Anotar
                    </Button>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
                <OptionTabs aria-label="Quem pode ver a imagem" options={EXPOSURE_OPTIONS} value={choice ?? ("" as Exposure)} disabled={disabled} onChange={choose} />
                <Button disabled={disabled || !choice} onClick={() => choice && onConfirm({ exposure: choice, findings: [...rows] })}>
                    Confirmar conferência
                </Button>
            </div>
            {choice === "master" && <p className="text-xs text-white/60">Você ainda pode usar o mapa em preparação. Ativar a cena ou mostrar a imagem pede uma confirmação a mais.</p>}
        </section>
    )
}

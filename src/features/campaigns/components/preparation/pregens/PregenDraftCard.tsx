"use client"

import { Check, ChevronDown, CircleAlert, CircleDashed, CircleStop, FileText, Loader2, Play, RefreshCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { GlassImage } from "@/components/ui/glass-image"
import { cn } from "@/core/utils"
import { PREGEN_NEEDS, PREGEN_PART_LABELS, PREGEN_PARTS, PREGEN_STATE_LABELS, type PregenPart, type PregenState } from "../../../pregens/constants"
import type { PregenDraftDto, PregenSpentDto } from "../../../pregens/dto"
import { costText, plural } from "../materials/materials-ui"

export function spentText(spent: PregenSpentDto | null): string {
    if (!spent) return "Não foi possível ler o custo agora."
    if (!spent.calls) return ""
    return [spent.usd !== null && `Custo: ${costText(spent.usd)}`, spent.unknown > 0 && `${plural(spent.unknown, ["pedido sem custo registrado", "pedidos sem custo registrado"])}, que pode ter sido cobrado`].filter(Boolean).join(" · ")
}

function StateIcon({ state }: { state: PregenState }) {
    if (state === "ready") return <Check className="size-3.5 text-emerald-300" aria-hidden />
    if (state === "running") return <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
    if (state === "failed") return <CircleAlert className="size-3.5 text-amber-300" aria-hidden />
    if (state === "stopped") return <CircleStop className="size-3.5" aria-hidden />
    return <CircleDashed className="size-3.5 opacity-60" aria-hidden />
}

/** Só dá para refazer o que não espera outra parte. */
export const redoable = ({ parts }: PregenDraftDto, images: boolean): PregenPart[] => PREGEN_PARTS.filter((part) => (part !== "portrait" || images) && (!PREGEN_NEEDS[part] || parts[PREGEN_NEEDS[part]].state === "ready"))

export function RedoMenu({ draft, images, disabled, onRedo }: { draft: PregenDraftDto; images: boolean; disabled: boolean; onRedo: (part: PregenPart) => void }) {
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={disabled} aria-label={`Refazer uma parte de ${draft.name}`}>
                    <RefreshCw aria-hidden /> Refazer <ChevronDown aria-hidden />
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="start">
                {redoable(draft, images).map((part) => (
                    <GlassDropdownMenuItem key={part} onSelect={() => onRedo(part)}>
                        {PREGEN_PART_LABELS[part]}
                    </GlassDropdownMenuItem>
                ))}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

/** Um personagem em revisão: o que está pronto, o que impede e o que fazer. */
export function PregenDraftCard({
    draft,
    images,
    editable,
    disabled,
    onOpen,
    onApprove,
    onRedo,
    onResume,
    onStop,
    onDiscard,
}: {
    draft: PregenDraftDto
    images: boolean
    editable: boolean
    disabled: boolean
    /** Ausente enquanto a ficha não existe. */
    onOpen?: () => void
    onApprove: () => void
    onRedo: (part: PregenPart) => void
    onResume: () => void
    onStop: () => void
    onDiscard: () => void
}) {
    const { name, parts, busy, blocks, warnings, portraitMissing } = draft
    const unfinished = PREGEN_PARTS.some((part) => parts[part].state === "failed" || parts[part].state === "stopped")
    const cost = spentText(draft.spent)
    return (
        <li aria-label={name} aria-busy={busy} className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/80">
            <div className="flex gap-3">
                {draft.photo && (
                    <GlassImage
                        src={draft.photo}
                        alt={`Imagem de ${name}`}
                        triggerClassName="h-24 w-16 shrink-0 overflow-hidden rounded-lg"
                        className="h-full w-full rounded-lg aspect-auto"
                        imageClassName="object-cover mix-blend-normal"
                        showOverlay={false}
                        expandLabel={`Abrir imagem ampliada de ${name}`}
                    />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                    <div>
                        <h4 className="break-words font-semibold text-white">{name}</h4>
                        <p className="text-xs text-white/60">{draft.summary}</p>
                    </div>
                    <ul aria-label={`Andamento de ${name}`} className="flex flex-wrap gap-1.5">
                        {PREGEN_PARTS.map((part) => (
                            <li key={part} className={cn("inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs", parts[part].state === "failed" && "bg-amber-500/15 text-amber-100")}>
                                <StateIcon state={parts[part].state} />
                                {PREGEN_PART_LABELS[part]}: {PREGEN_STATE_LABELS[parts[part].state].toLowerCase()}
                                {parts[part].edited && " · você mudou"}
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
            {PREGEN_PARTS.filter((part) => parts[part].failure).map((part) => (
                <div key={part} className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100">
                    <p>
                        <strong>{PREGEN_PART_LABELS[part]}:</strong> {parts[part].failure}
                    </p>
                    {parts[part].problems.length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                            {parts[part].problems.map((problem) => (
                                <li key={problem}>{problem}</li>
                            ))}
                        </ul>
                    )}
                </div>
            ))}
            {!busy && blocks.length > 0 && (
                <div>
                    <p className="font-medium text-white">Antes de aprovar</p>
                    <ul aria-label={`O que falta em ${name}`} className="list-disc space-y-0.5 pl-5 text-xs text-amber-100">
                        {blocks.map((block) => (
                            <li key={block}>{block}</li>
                        ))}
                    </ul>
                </div>
            )}
            {!busy && warnings.length > 0 && (
                <div>
                    <p className="font-medium text-white">Vale conferir</p>
                    <ul aria-label={`Avisos de ${name}`} className="list-disc space-y-0.5 pl-5 text-xs text-white/70">
                        {warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                        ))}
                    </ul>
                </div>
            )}
            {!busy && portraitMissing && !blocks.length && <p className="text-xs text-amber-100">Falta o retrato: refaça, envie um pela ficha ou use sem retrato.</p>}
            {cost && <p className="text-xs text-white/60">{cost}</p>}
            <div className="flex flex-wrap items-center gap-2">
                {onOpen && (
                    <Button size="sm" variant="outline" aria-label={`Abrir a ficha de ${name}`} onClick={onOpen}>
                        <FileText aria-hidden /> Abrir ficha
                    </Button>
                )}
                {editable && busy && (
                    <Button size="sm" variant="ghost" disabled={disabled} aria-label={`Parar ${name}`} onClick={onStop}>
                        <CircleStop aria-hidden /> Parar
                    </Button>
                )}
                {editable && !busy && (
                    <>
                        {unfinished && (
                            <Button size="sm" variant="outline" disabled={disabled} aria-label={`Continuar ${name}`} onClick={onResume}>
                                <Play aria-hidden /> Continuar
                            </Button>
                        )}
                        <RedoMenu draft={draft} images={images} disabled={disabled || draft.locked} onRedo={onRedo} />
                        <Button size="sm" variant="ghost" disabled={disabled} aria-label={`Descartar ${name}`} onClick={onDiscard}>
                            <Trash2 aria-hidden /> Descartar
                        </Button>
                        <Button size="sm" className="ml-auto" disabled={disabled || blocks.length > 0} aria-label={portraitMissing ? `Usar ${name} sem retrato` : `Aprovar e disponibilizar ${name}`} onClick={onApprove}>
                            <Check aria-hidden /> {portraitMissing ? "Usar sem retrato" : "Aprovar e disponibilizar"}
                        </Button>
                    </>
                )}
            </div>
        </li>
    )
}

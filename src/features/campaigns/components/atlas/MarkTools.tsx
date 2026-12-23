"use client"

import { useEffect, useRef } from "react"
import { Crosshair, Loader2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { ATLAS_LIMITS, MARK_MIN_POINTS, type MarkShape } from "../../atlas/constants"
import type { PlaceInput } from "../../atlas/schema"
import { EntryPicker, type PickedEntry } from "../journal/EntryPicker"
import type { MapDraft } from "./AtlasMap"
import { ColorField } from "./ColorField"

export type DraftJob = { type: "place"; place: Pick<PlaceInput, "entryId" | "title" | "parentId" | "level">; name: string } | { type: "mark"; entry: PickedEntry | null; label: string } | { type: "redraw"; id: string; revision: number } | { type: "trace"; journeyId: string; from: string; to: string }

const HINTS: Record<MarkShape, string> = {
    point: "Toque onde o ponto fica. Arraste-o para ajustar.",
    label: "Toque onde o rótulo fica.",
    area: "Toque para contornar a área: ao menos três pontos.",
    path: "Toque para traçar o caminho, na ordem em que é percorrido.",
}

/** Rascunho de um ponto, área, caminho, rótulo ou traçado de viagem. Nada é gravado antes de "Salvar". */
export function DraftBar({ campaignId, draft, job, busy, onJob, onColor, onCenter, onUndo, onCancel, onSave }: { campaignId: string; draft: MapDraft; job: DraftJob; busy: boolean; onJob: (job: DraftJob) => void; onColor: (color: string) => void; onCenter: () => void; onUndo: () => void; onCancel: () => void; onSave: () => void }) {
    const single = draft.shape === "point" || draft.shape === "label"
    const enough = draft.points.length >= (job.type === "trace" ? 1 : MARK_MIN_POINTS[draft.shape])
    const named = job.type !== "mark" || !!job.entry || !!job.label.trim() || !single
    // A barra empurra o mapa para baixo: sem rolar, o toque caía fora da tela no celular.
    const root = useRef<HTMLElement>(null)
    useEffect(() => {
        root.current?.scrollIntoView({ block: "start" })
    }, [])
    return (
        <section ref={root} aria-label="Desenho em andamento" className="scroll-mt-20 space-y-2 rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">
            <p className="text-white/90" role="status">
                {job.type === "trace" ? "Toque nos pontos por onde o grupo passou entre as duas paradas." : job.type === "place" ? `Toque onde fica ${job.name}.` : HINTS[draft.shape]} <span className="pointer-coarse:hidden">No teclado: setas movem o mapa e Enter marca o centro.</span>
            </p>
            {job.type === "mark" && (
                <div className="grid gap-2 sm:grid-cols-2">
                    {draft.shape !== "label" && <EntryPicker campaignId={campaignId} value={job.entry} onChange={(entry) => onJob({ ...job, entry })} placeholder="Registro do diário (opcional)" />}
                    {!job.entry && <Input aria-label="Nome no mapa" placeholder="Nome no mapa" value={job.label} maxLength={ATLAS_LIMITS.label} onChange={(event) => onJob({ ...job, label: event.target.value })} />}
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
                {job.type === "mark" && <ColorField value={draft.color} onChange={onColor} disabled={busy} />}
                <Button size="sm" variant="outline" onClick={onCenter} disabled={busy}>
                    <Crosshair aria-hidden /> Marcar o centro
                </Button>
                {!single && (
                    <Button size="sm" variant="outline" onClick={onUndo} disabled={busy || !draft.points.length}>
                        <Undo2 aria-hidden /> Desfazer ponto
                    </Button>
                )}
                <span className="ml-auto flex gap-2">
                    <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
                        Cancelar
                    </Button>
                    <Button size="sm" onClick={onSave} disabled={busy || !enough || !named}>
                        {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar
                    </Button>
                </span>
            </div>
        </section>
    )
}

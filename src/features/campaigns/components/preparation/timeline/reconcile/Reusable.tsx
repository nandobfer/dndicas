"use client"

import { useState } from "react"
import { Recycle } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { ReconcileDto, ReusableDto } from "../../../../reconcile/dto"
import { RESOURCE_LABELS } from "../../../../reconcile/view"
import { Fold } from "./Fold"
import { useReconcile } from "./reconcile-context"

const WHY: Record<ReusableDto["why"], string> = { archived: "Arquivado", skipped: "Pulado na mesa", postponed: "Adiado na mesa" }

/** Guardados: cenas e encontros que ficaram pelo caminho e ainda servem. */
export function Reusable({ onDone }: { onDone: (dto: ReconcileDto | null) => boolean }) {
    const { dto, editable, actions } = useReconcile()
    const [using, setUsing] = useState<ReusableDto | null>(null)
    if (!dto.reusable.length) return null
    return (
        <Fold title="Guardados" count={dto.reusable.length}>
            <ul className="space-y-1.5">
                {dto.reusable.map((row) => (
                    <li key={`${row.from}:${row.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-2">
                        <div className="mr-auto min-w-0">
                            <p className="break-words font-medium">{row.title}</p>
                            <p className="break-words text-xs text-white/60">
                                {row.kind === "scene" ? "Cena" : "Encontro"}
                                {row.place && ` de “${row.place}”`} · {WHY[row.why]}
                                {row.resources.length > 0 && ` · ${row.resources.map((kind) => RESOURCE_LABELS[kind]).join(", ")}`}
                            </p>
                        </div>
                        {editable && (
                            <Button size="sm" variant="outline" disabled={actions.pending} aria-label={`Reaproveitar ${row.title}`} onClick={() => setUsing(row)}>
                                <Recycle aria-hidden /> Reaproveitar
                            </Button>
                        )}
                    </li>
                ))}
            </ul>
            {using && <ReuseDialog row={using} onClose={() => setUsing(null)} onDone={onDone} />}
        </Fold>
    )
}

function ReuseDialog({ row, onClose, onDone }: { row: ReusableDto; onClose: () => void; onDone: (dto: ReconcileDto | null) => boolean }) {
    const { dto, actions } = useReconcile()
    const places = dto.places.filter((place) => place.open && (row.kind === "scene" || place.scenes.length))
    const [sessionId, setSession] = useState(places[0]?.id ?? "")
    const scenes = places.find((place) => place.id === sessionId)?.scenes ?? []
    const [picked, setScene] = useState("")
    const sceneId = scenes.some((scene) => scene.id === picked) ? picked : (scenes[0]?.id ?? "")
    const confirm = async () => {
        if (onDone(await actions.run({ path: "reuse", body: { source: { from: row.from, id: row.id }, sessionId, sceneId: row.kind === "encounter" ? sceneId : null } }))) onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={`Reaproveitar “${row.title}”?`} description={places.length ? "Entra uma cópia, com os mesmos mapa, imagem e elenco. O que aconteceu com o original não vem junto." : "Prepare uma sessão que ainda não foi jogada para levar isto a ela."} confirmLabel="Levar para a sessão" confirmDisabled={!places.length} pending={actions.pending} onConfirm={() => void confirm()}>
            {places.length > 0 && (
                <div className="space-y-3">
                    <Pick id="reuso-sessao" label="Sessão" value={sessionId} options={places} onChange={setSession} />
                    {row.kind === "encounter" && <Pick id="reuso-cena" label="Cena que recebe o encontro" value={sceneId} options={scenes} onChange={setScene} />}
                </div>
            )}
        </ConfirmDialog>
    )
}

function Pick({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: readonly { id: string; title: string }[]; onChange: (id: string) => void }) {
    return (
        <div className="space-y-1.5">
            <Label htmlFor={id}>{label}</Label>
            <Select value={value} onValueChange={onChange}>
                <SelectTrigger id={id} aria-label={label}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                            {option.title}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}

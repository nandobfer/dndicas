"use client"

import { useState } from "react"
import { Eye, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { ReconcileApplicationDto, ReconcileDto } from "../../../../reconcile/dto"
import { fieldOf } from "../../../../reconcile/patch"
import { changesText } from "../../../../reconcile/view"
import { CheckboxField } from "../../../CheckboxField"
import { plural } from "../../materials/materials-ui"
import { versionDate } from "../VersionsDialog"
import { FieldsDiff } from "./FieldText"
import { Fold } from "./Fold"
import { useReconcile } from "./reconcile-context"

const TYPES: Record<ReconcileApplicationDto["changes"][number]["type"], string> = { text: "adaptado", removed: "saiu do roteiro", archived: "foi para Guardados", settled: "mantido como estava", added: "reaproveitado" }
const when = (at: number) => versionDate(new Date(at).toISOString())

/** O que já foi aplicado, com o antes e o depois de cada item e o desfazer. */
export function History({ onDone, onVersion }: { onDone: (dto: ReconcileDto | null, application?: string) => boolean; onVersion: (version: number) => void }) {
    const { dto, editable, actions } = useReconcile()
    const [undoing, setUndoing] = useState<ReconcileApplicationDto | null>(null)
    const [reading, setReading] = useState<string | null>(null)
    if (!dto.applications.length) return null
    return (
        <Fold title="Histórico" count={dto.applications.length}>
            <ol className="space-y-2">
                {dto.applications.map((row) => (
                    <li key={row.id} data-testid="adjust-application" className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="mr-auto min-w-0">
                                <p className="font-medium">{row.kind === "apply" ? "Ajustes aplicados" : "Reaproveitado"} em {when(row.at)}</p>
                                <p className="text-xs text-white/60">{changesText(row.changes)}</p>
                                {row.undone && (
                                    <p className="text-xs text-amber-200">
                                        Desfeito em {when(row.undone.at)}
                                        {row.undone.left > 0 && `. ${plural(row.undone.left, ["mudança ficou", "mudanças ficaram"])} como ${row.undone.left === 1 ? "estava" : "estavam"}`}
                                    </p>
                                )}
                            </div>
                            <Button size="sm" variant="ghost" aria-expanded={reading === row.id} onClick={() => setReading(reading === row.id ? null : row.id)}>
                                <Eye aria-hidden /> {reading === row.id ? "Ocultar mudanças" : "Ver mudanças"}
                            </Button>
                            {editable && row.undo && (
                                <Button size="sm" variant="outline" disabled={actions.pending} onClick={() => setUndoing(row)}>
                                    <Undo2 aria-hidden /> Desfazer
                                </Button>
                            )}
                        </div>
                        {reading === row.id && (
                            <div className="space-y-3 border-t border-white/10 pt-2">
                                {row.changes.map((change) => (
                                    <div key={change.id} className="space-y-1.5">
                                        <p className="break-words">
                                            {change.title || change.label} <span className="text-xs text-white/60">{TYPES[change.type]}</span>
                                        </p>
                                        {change.type === "text" && <FieldsDiff keys={Object.keys(change.after)} labels={change.labels} sides={[change.before, change.after]} names={["Antes", "Depois"]} />}
                                    </div>
                                ))}
                                {(row.planVersion !== null || row.sessionVersions.length > 0) && (
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                                        <p className="min-w-0">
                                            {row.sessionVersions.length > 0 ? `O roteiro inteiro de antes está nas versões de ${plural(row.sessionVersions.length, ["sessão", "sessões"])}.` : "O plano inteiro de antes está nas versões."}
                                        </p>
                                        {row.planVersion !== null && (
                                            <Button size="sm" variant="ghost" onClick={() => onVersion(row.planVersion!)}>
                                                Ver o plano de antes
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </li>
                ))}
            </ol>
            {undoing?.undo && <UndoDialog row={undoing} undo={undoing.undo} onClose={() => setUndoing(null)} onDone={onDone} />}
        </Fold>
    )
}

function UndoDialog({ row, undo, onClose, onDone }: { row: ReconcileApplicationDto; undo: NonNullable<ReconcileApplicationDto["undo"]>; onClose: () => void; onDone: (dto: ReconcileDto | null, application?: string) => boolean }) {
    const { actions } = useReconcile()
    const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set())
    const confirm = async () => {
        onDone(await actions.run({ path: `undo/${row.id}`, body: { stamp: undo.stamp, overwrite: [...overwrite] } }), row.id)
        onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title="Desfazer esta aplicação?" description={`${undo.back ? `${plural(undo.back, ["mudança volta", "mudanças voltam"])} ao que ${undo.back === 1 ? "era" : "eram"}.` : "Nada volta sozinho."} O que aconteceu na campanha não muda.`} confirmLabel="Desfazer" confirmDisabled={!undo.back && !overwrite.size} pending={actions.pending} onConfirm={() => void confirm()}>
            <div className="max-h-[50dvh] space-y-4 overflow-y-auto text-sm">
                {undo.edited.length > 0 && (
                    <section aria-label="Editado depois" className="space-y-2">
                        <p className="text-xs text-amber-200">Você mexeu nisto depois de aplicar. Fica como está, a não ser que você marque.</p>
                        <ul className="space-y-2">
                            {undo.edited.map((item) => (
                                <li key={item.id} className="space-y-1 rounded-lg border border-white/10 p-2">
                                    <CheckboxField
                                        checked={overwrite.has(item.id)}
                                        label={`Voltar ${item.label} de ${item.title}`}
                                        onChange={(on) =>
                                            setOverwrite((before) => {
                                                const next = new Set(before)
                                                if (on) next.add(item.id)
                                                else next.delete(item.id)
                                                return next
                                            })
                                        }
                                    >
                                        Voltar “{item.title}” ({item.label.toLowerCase()})
                                    </CheckboxField>
                                    <FieldsDiff keys={[fieldOf(item.id)]} labels={{ [fieldOf(item.id)]: item.label }} sides={[{ [fieldOf(item.id)]: item.before }, { [fieldOf(item.id)]: item.now }]} names={["Voltaria a ser", "Agora"]} />
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {undo.stuck.length > 0 && (
                    <section aria-label="Não volta" className="space-y-1 text-xs text-white/70">
                        <p>Não dá para voltar:</p>
                        <ul className="list-disc space-y-0.5 pl-4">
                            {undo.stuck.map((item) => (
                                <li key={item.id} className="break-words">
                                    {item.title} ({item.why.charAt(0).toLowerCase() + item.why.slice(1)})
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </div>
        </ConfirmDialog>
    )
}

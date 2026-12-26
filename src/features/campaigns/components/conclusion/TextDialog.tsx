"use client"

import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { CONCLUSION_LIMITS as L, CONCLUSION_SECTION_LABELS, type ConclusionSection } from "../../conclusion/constants"
import type { ConclusionSubject } from "../../conclusion/schema"
import type { ConclusionItemDto } from "../../conclusion/types"
import type { ConclusionActions } from "../../hooks/useConclusion"
import { DialogActions, FormError, GuardedModal } from "../closing/ClosingDialog"

export interface TextStart {
    section: ConclusionSection
    /** O texto que está sendo corrigido; sem ele, é um novo. */
    item?: ConclusionItemDto
    subject?: ConclusionSubject & { name: string }
}

/** Escrever ou corrigir um texto do final. O que foi digitado só se perde se o mestre descartar. */
export function TextDialog({ start, item, npcs, actions, onClose }: { start: TextStart; /** Como está agora: outra janela pode ter mudado. */ item?: ConclusionItemDto; /** Os que ainda não têm um destino escrito. */ npcs: { id: string; name: string }[]; actions: ConclusionActions; onClose: () => void }) {
    const id = useId()
    const { section, subject } = start
    const [base, setBase] = useState({ title: start.item?.title ?? "", body: start.item?.body ?? "", revision: start.item?.revision ?? 0 })
    const [title, setTitle] = useState(base.title || (subject && section === "epilogue" ? `Epílogo de ${subject.name}` : ""))
    const [first] = useState(title)
    const [body, setBody] = useState(base.body)
    const [npc, setNpc] = useState("")
    const busy = actions.isPending
    const dirty = body !== base.body || title !== (base.title || first) || npc !== ""
    const picking = section === "npc" && !start.item
    const behind = Boolean(item && item.revision !== base.revision) && !busy
    const missing = (picking && !npc) || !title.trim() || !body.trim()
    const save = () => {
        if (missing || behind) return
        const text = { title: title.trim(), body: body.trim() }
        const target: ConclusionSubject | null = picking ? { kind: "npc", id: npc } : subject ? { kind: subject.kind, id: subject.id } : null
        actions.mutate(start.item ? { type: "edit", id: start.item.id, revision: base.revision, input: text } : { type: "write", input: { section, subject: target, ...text } }, { onSuccess: onClose })
    }
    return (
        <GuardedModal title={subject && section !== "npc" ? `${CONCLUSION_SECTION_LABELS[section]}: ${subject.name}` : CONCLUSION_SECTION_LABELS[section]} description="Só você vê, até publicar." dirty={dirty} busy={busy} onClose={onClose}>
            {(close) => (
                <form
                    className="space-y-4 text-sm"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        save()
                    }}
                >
                    {picking && (
                        <div className="space-y-1.5">
                            <span className="block font-semibold text-white">NPC</span>
                            <Select value={npc} disabled={busy} onValueChange={setNpc}>
                                <SelectTrigger aria-label="NPC">
                                    <SelectValue placeholder="Escolha o NPC" />
                                </SelectTrigger>
                                <SelectContent>
                                    {npcs.map((row) => (
                                        <SelectItem key={row.id} value={row.id}>
                                            {row.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                    <div className="space-y-1.5">
                        <label htmlFor={`${id}-title`} className="block font-semibold text-white">
                            Título
                        </label>
                        <Input id={`${id}-title`} value={title} maxLength={L.title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor={`${id}-body`} className="block font-semibold text-white">
                            Texto
                        </label>
                        <Textarea id={`${id}-body`} rows={10} value={body} maxLength={L.body} disabled={busy} onChange={(event) => setBody(event.target.value)} />
                    </div>
                    {behind ? (
                        <FormError>
                            <p>Este texto mudou em outra janela. O que você escreveu continua aqui.</p>
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" size="sm" variant="outline" onClick={() => setBase({ ...base, revision: item!.revision })}>
                                    Manter o meu
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                        setBase({ title: item!.title, body: item!.body, revision: item!.revision })
                                        setTitle(item!.title)
                                        setBody(item!.body)
                                    }}
                                >
                                    Usar o da outra janela
                                </Button>
                            </div>
                        </FormError>
                    ) : (
                        actions.isError && (
                            <FormError>
                                <p>{apiErrorMessage(actions.error, "Não foi possível salvar.")} O que você escreveu continua aqui.</p>
                            </FormError>
                        )
                    )}
                    <DialogActions>
                        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={busy || missing || behind || Boolean(start.item && !dirty)}>
                            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar
                        </Button>
                    </DialogActions>
                </form>
            )}
        </GuardedModal>
    )
}

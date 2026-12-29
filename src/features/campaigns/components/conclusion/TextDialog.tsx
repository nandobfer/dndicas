"use client"

import { useId, useState } from "react"
import Link from "next/link"
import { Loader2, SquareArrowOutUpRight } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { CONCLUSION_LIMITS as L, CONCLUSION_SECTION_LABELS, type ConclusionSection } from "../../conclusion/constants"
import { slotOf } from "../../conclusion/rules"
import type { ConclusionSubject } from "../../conclusion/schema"
import type { ConclusionItemDto } from "../../conclusion/types"
import type { ConclusionActions } from "../../hooks/useConclusion"
import { journalHref } from "../../journal/links"
import { DialogActions, FormError, GuardedModal } from "../closing/ClosingDialog"
import { useUpdateHold } from "@/features/desktop/update-activity"

export interface TextStart {
    section: ConclusionSection
    /** O texto que está sendo corrigido; sem ele, é um novo. */
    item?: ConclusionItemDto
    subject?: ConclusionSubject & { name: string }
}

/** Escrever ou corrigir um texto do final. O que foi digitado só se perde se o mestre descartar. */
export function TextDialog({ campaignId, start, items, npcs, actions, onClose }: { campaignId: string; start: TextStart; /** Como estão agora: outra janela pode ter mudado um deles, e uma rodada da IA troca as sugestões. */ items: ConclusionItemDto[]; /** Os que ainda não têm um destino escrito. */ npcs: { id: string; name: string }[]; actions: ConclusionActions; onClose: () => void }) {
    const id = useId()
    const { section, subject } = start
    const [base, setBase] = useState({ id: start.item?.id ?? null, title: start.item?.title ?? "", body: start.item?.body ?? "", revision: start.item?.revision ?? 0 })
    const [title, setTitle] = useState(base.title || (subject && section === "epilogue" ? `Epílogo de ${subject.name}` : ""))
    const [first] = useState(title)
    const [body, setBody] = useState(base.body)
    const [npc, setNpc] = useState("")
    const busy = actions.isPending
    const dirty = body !== base.body || title !== (base.title || first) || npc !== ""
    useUpdateHold("editing", dirty || busy)
    const item = items.find((row) => row.id === base.id)
    const picking = section === "npc" && !start.item && base.id === null
    const target: ConclusionSubject | null = picking ? (npc ? { kind: "npc", id: npc } : null) : subject ? { kind: subject.kind, id: subject.id } : null
    const behind = Boolean(item && item.revision !== base.revision) && !busy
    // Uma rodada nova troca a sugestão que estava aberta, ou ocupa o lugar do texto que o mestre está escrevendo.
    const slot = slotOf({ section, subject: target })
    const next = !item && !busy && slot ? items.find((row) => row.status !== "discarded" && slotOf(row) === slot) : undefined
    const replaced = !item && !busy && (base.id !== null || Boolean(next))
    /** O que ocupa o lugar já foi publicado: a única cópia é a do Diário, e salvar aqui seria sempre recusado. */
    const published = [replaced ? next : behind ? item : undefined].find((row) => row?.status === "published")
    const missing = (picking && !npc) || !title.trim() || !body.trim()
    /** O texto do mestre passa a valer sobre o que existe agora. Só grava quando ele salvar. */
    const rebase = (onto: { id: string | null; title: string; body: string; revision: number }, adopt = false) => {
        setBase({ id: onto.id, title: onto.title, body: onto.body, revision: onto.revision })
        if (adopt) {
            setTitle(onto.title)
            setBody(onto.body)
        }
        actions.reset()
    }
    const save = () => {
        if (missing || behind || replaced) return
        const text = { title: title.trim(), body: body.trim() }
        actions.mutate(base.id ? { type: "edit", id: base.id, revision: base.revision, input: text } : { type: "write", input: { section, subject: target, ...text } }, { onSuccess: onClose })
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
                    {published ? (
                        <FormError>
                            <p>“{published.title}” já foi publicado, e agora a correção é na entrada do Diário. O que você escreveu continua aqui, para copiar.</p>
                            {published.entry && (
                                <Button asChild size="sm" variant="outline">
                                    <Link href={journalHref(campaignId, { entryId: published.entry.id, kind: published.entry.kind })} target="_blank" rel="noopener">
                                        <SquareArrowOutUpRight aria-hidden /> Abrir no Diário
                                    </Link>
                                </Button>
                            )}
                        </FormError>
                    ) : replaced ? (
                        <FormError>
                            <p>{next ? `Este lugar do final agora é de “${next.title}”.` : "Uma nova rodada tirou esta sugestão da lista."} O que você escreveu continua aqui.</p>
                            <div className="flex flex-wrap gap-2">
                                {next ? (
                                    <>
                                        <Button type="button" size="sm" variant="outline" onClick={() => rebase(next)}>
                                            Manter o meu
                                        </Button>
                                        <Button type="button" size="sm" variant="ghost" onClick={() => rebase(next, true)}>
                                            Usar o que está lá
                                        </Button>
                                    </>
                                ) : (
                                    <Button type="button" size="sm" variant="outline" onClick={() => rebase({ id: null, title: "", body: "", revision: 0 })}>
                                        Guardar como um texto novo
                                    </Button>
                                )}
                            </div>
                        </FormError>
                    ) : behind ? (
                        <FormError>
                            <p>Este texto mudou em outra janela. O que você escreveu continua aqui.</p>
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" size="sm" variant="outline" onClick={() => rebase({ ...base, revision: item!.revision })}>
                                    Manter o meu
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => rebase(item!, true)}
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
                        <Button type="submit" disabled={busy || missing || behind || replaced || Boolean(base.id && !dirty)}>
                            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Salvar
                        </Button>
                    </DialogActions>
                </form>
            )}
        </GuardedModal>
    )
}

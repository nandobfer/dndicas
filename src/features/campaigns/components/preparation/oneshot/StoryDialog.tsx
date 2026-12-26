"use client"

import { useMemo } from "react"
import { Link2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { durationText } from "../../../chapters/view"
import { budgetOf, fitOf, timeText } from "../../../format/budget"
import { useCampaignStructure, useStructureActions } from "../../../hooks/useCampaignStructure"
import { isSheet, STRUCTURE_KIND_LABELS } from "../../../structure/constants"
import type { StructureDto } from "../../../structure/dto"
import { approvalList, previewApproval } from "../../../structure/preview"
import { partsOf } from "../../../structure/timing"
import { asItem, plainText, titleOf } from "../../../structure/view"
import { plural } from "../materials/materials-ui"
import { TargetChoice } from "../structure/ProposalPanel"
import { ProposalTextProvider } from "../structure/structure-context"
import { DecisionBody, DecisionDialog, DecisionWaiting, Facts, Warning } from "./DecisionDialog"

const LISTED = 12

interface Props {
    campaignId: string
    onDetails: () => void
    onClose: () => void
    onClosed: () => void
    onDone: () => void
}

/** A história proposta (DND-174). Aprovar leva tudo o que pode ser aplicado; o que tem dúvida de nome é resolvido aqui mesmo. */
export function StoryDialog(props: Props) {
    const query = useCampaignStructure(props.campaignId)
    return (
        <DecisionDialog title="Revisar a história" description="As fichas entram no Mundo e o roteiro na Linha do tempo, visíveis só para você." onClose={props.onClose} onClosed={props.onClosed}>
            {query.data?.run ? <Story {...props} dto={query.data} /> : <DecisionWaiting label="Abrindo a história…" title="Não foi possível abrir a história." query={query} />}
        </DecisionDialog>
    )
}

function Story({ campaignId, dto, onDetails, onClose, onDone }: Props & { dto: StructureDto }) {
    const run = dto.run!
    const actions = useStructureActions(campaignId, run.revision)
    const items = useMemo(() => dto.items.map(asItem), [dto.items])
    const byId = new Map(dto.items.map((item) => [item.id, item]))
    const pending = dto.items.filter((item) => item.status === "pending")
    const ids = pending.map((item) => item.id)
    const list = approvalList(ids, items)
    const asking = [...new Set(previewApproval(ids, items).blocked.map(({ by }) => by))].flatMap((id) => byId.get(id) ?? [])
    const left = ids.length - list.length
    const count = (...kinds: string[]) => dto.items.filter((item) => item.status !== "rejected" && kinds.includes(item.kind)).length
    const synopsis = dto.items.find((item) => item.kind === "story" && item.section === "synopsis" && item.status !== "rejected")
    const time = run.time ?? dto.planning.defaults
    const fit = fitOf(partsOf(items), budgetOf(time).total)
    const planned = dto.items.some((item) => item.kind === "chapter" && item.status === "approved")
    // O que sobrou depende de uma escolha, e o plano já tem por onde seguir.
    const skipping = !list.length && planned
    const confirm = async () => {
        // Numa lista que mudou, o servidor recusa, a proposta é relida e a janela já mostra a nova.
        const result = skipping ? await actions.finish() : await actions.approve(ids, list)
        if (result !== "saved") return
        onDone()
        if (skipping || !left) onClose()
    }
    const text = useMemo(() => ({ campaignId, items: new Map(), mentions: [], known: new Map(), sources: dto.sources, open: () => undefined, openSource: () => undefined }), [campaignId, dto.sources])
    return (
        <ProposalTextProvider value={text}>
            <DecisionBody
                pending={actions.busy}
                disabled={!dto.canEdit || run.state === "running" || (!list.length && !skipping)}
                confirmLabel={skipping ? "Seguir sem estas fichas" : undefined}
                onConfirm={() => void confirm()}
                onDetails={onDetails}
                onClose={onClose}
            >
                {synopsis && <p className="line-clamp-6 whitespace-pre-line break-words text-white/80">{plainText(synopsis.content.segments)}</p>}
                <Facts
                    rows={[
                        { label: "Tempo de jogo", value: timeText(time) ?? "Não informado" },
                        { label: count("chapter") === 1 ? "Capítulo" : "Capítulos", value: count("chapter") },
                        { label: "Marcos", value: count("milestone") },
                        { label: "Desfechos", value: count("ending") },
                        { label: "Fichas", value: dto.items.filter((item) => isSheet(item.kind) && item.status !== "rejected").length },
                    ]}
                />
                {fit.fit === "over" && <Warning>O essencial passa {durationText(fit.over)} do tempo de jogo. Dá para aprovar assim ou ajustar em Revisar detalhes.</Warning>}
                {run.doubts.length > 0 && (
                    <section aria-label="Podem ser a mesma coisa" className="space-y-2">
                        <h4 className="font-semibold text-white">Podem ser a mesma coisa</h4>
                        <ul className="space-y-2">
                            {run.doubts.slice(0, LISTED).map((row) => {
                                const names = [row.a, row.b].map((id) => (byId.get(id) ? titleOf(byId.get(id)!) : "Item removido"))
                                return (
                                    <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 p-3">
                                        <span className="min-w-0 flex-1 basis-48 break-words text-white">
                                            {names[0]} e {names[1]}
                                            {row.reason && <span className="block text-xs text-white/60">{row.reason}</span>}
                                        </span>
                                        <Button size="sm" variant="outline" disabled={actions.busy} aria-label={`É a mesma: ${names[0]} e ${names[1]}`} onClick={() => void actions.command({ type: "identity", id: row.id, same: true })}>
                                            <Link2 aria-hidden /> É a mesma
                                        </Button>
                                        <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`São diferentes: ${names[0]} e ${names[1]}`} onClick={() => void actions.command({ type: "identity", id: row.id, same: false })}>
                                            <Unlink aria-hidden /> São diferentes
                                        </Button>
                                    </li>
                                )
                            })}
                        </ul>
                        {run.doubts.length > LISTED && <p className="text-xs text-white/60">Mais {run.doubts.length - LISTED} em Revisar detalhes.</p>}
                    </section>
                )}
                {asking.length > 0 && (
                    <section aria-label="Falta uma escolha sua" className="space-y-3">
                        <h4 className="font-semibold text-white">Falta uma escolha sua</h4>
                        {asking.slice(0, LISTED).map((item) => (
                            <div key={item.id} className="rounded-xl border border-amber-400/25 p-3">
                                <TargetChoice item={item} title={titleOf(item)} kindLabel={STRUCTURE_KIND_LABELS[item.kind]} records={dto.records} editable={dto.canEdit} busy={actions.busy} onChoose={(target) => void actions.command({ type: "target", id: item.id, target })} hint="O texto novo é acrescentado ao registro. O que você já escreveu nele continua." />
                            </div>
                        ))}
                    </section>
                )}
                <p role="status" className="text-white/70">
                    {list.length ? `${plural(list.length, ["item entra", "itens entram"])} no plano ao aprovar.` : "Nada pode ser aprovado ainda."}
                    {left > 0 && ` ${plural(left, ["item fica", "itens ficam"])} de fora até você escolher a quem se refere.`}
                </p>
            </DecisionBody>
        </ProposalTextProvider>
    )
}

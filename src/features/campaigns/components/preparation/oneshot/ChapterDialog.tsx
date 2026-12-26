"use client"

import { useMemo } from "react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { CHAPTER_PART_LABELS } from "../../../chapters/constants"
import type { ChapterDto } from "../../../chapters/dto"
import { useCampaignChapter, useChapterActions } from "../../../hooks/useCampaignChapters"
import { plural } from "../materials/materials-ui"
import { TargetChoice } from "../structure/ProposalPanel"
import { ProposalTextProvider } from "../structure/structure-context"
import { DecisionBody, DecisionDialog, DecisionWaiting, Facts, Warning } from "./DecisionDialog"

interface Props {
    campaignId: string
    chapterId: string
    onDetails: () => void
    onClose: () => void
    onClosed: () => void
    onDone: () => void
}

/** As cenas, o elenco e a divisão em sessões de um capítulo (DND-174). Nada muda no plano antes da confirmação. */
export function ChapterDialog(props: Props) {
    const query = useCampaignChapter(props.campaignId, props.chapterId)
    return (
        <DecisionDialog title={query.data ? `Revisar as sessões de “${query.data.title}”` : "Revisar as sessões"} description="Tudo entra visível só para você. O plano de agora fica guardado nas versões." onClose={props.onClose} onClosed={props.onClosed}>
            {query.data ? <Chapter {...props} dto={query.data} /> : <DecisionWaiting label="Abrindo as sessões…" title="Não foi possível abrir as sessões." query={query} />}
        </DecisionDialog>
    )
}

function Chapter({ campaignId, chapterId, dto, onDetails, onClose, onDone }: Props & { dto: ChapterDto }) {
    const actions = useChapterActions(campaignId)
    const { run, preview, options, chosen } = dto
    const sessions = options.find((option) => option.id === chosen)?.sessions ?? []
    const blocked = preview.blocked.flatMap((id) => dto.parts.find((part) => part.id === id) ?? [])
    const alive = dto.parts.filter((part) => part.status !== "rejected")
    const held = preview.tied.length > 0 || preview.scripted.length > 0
    const confirm = async () => {
        // Se a proposta mudou, o servidor recusa e a janela mostra a nova.
        if ((await actions.apply(chapterId, run.revision, dto.planRevision, preview.changes)) !== "saved") return
        onDone()
        onClose()
    }
    const text = useMemo(() => ({ campaignId, items: new Map(), mentions: [], known: new Map(), sources: dto.sources, open: () => undefined, openSource: () => undefined }), [campaignId, dto.sources])
    return (
        <ProposalTextProvider value={text}>
            <DecisionBody pending={actions.busy} disabled={!dto.canEdit || run.state === "running" || !preview.changes.length || held || blocked.length > 0} onConfirm={() => void confirm()} onDetails={onDetails} onClose={onClose}>
                <Facts
                    rows={[
                        { label: sessions.length === 1 ? "Sessão" : "Sessões", value: sessions.length },
                        { label: "Situações", value: alive.filter((part) => part.section === "situation").length },
                        { label: "Marcos", value: alive.filter((part) => part.kind === "milestone").length },
                        { label: "Fichas novas", value: preview.counts.sheets },
                    ]}
                />
                {options.length > 1 && !held && <OptionTabs aria-label="Divisão em sessões" className="flex-wrap" value={chosen ?? ""} options={options.map((option, i) => ({ value: option.id, label: `${i + 1}. ${option.origin === "current" ? "Como está" : option.origin === "mine" ? "A sua" : plural(option.sessions.length, ["sessão", "sessões"])}`, disabled: actions.busy }))} onChange={(option) => void actions.command(chapterId, run.revision, { type: "choose", option })} />}
                {sessions.length > 0 && (
                    <ol aria-label="Sessões propostas" className="space-y-2">
                        {sessions.map((session, i) => (
                            <li key={session.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                <p className="break-words font-medium text-white">
                                    {i + 1}. {session.title}
                                </p>
                                {session.summary && <p className="line-clamp-3 break-words text-xs text-white/65">{session.summary}</p>}
                            </li>
                        ))}
                    </ol>
                )}
                {blocked.length > 0 && (
                    <section aria-label="Falta uma escolha sua" className="space-y-3">
                        <h4 className="font-semibold text-white">Falta uma escolha sua</h4>
                        {blocked.map((part) => (
                            <div key={part.id} className="rounded-xl border border-amber-400/25 p-3">
                                <TargetChoice item={part} title={part.content.title} kindLabel={CHAPTER_PART_LABELS[part.kind]} records={dto.records} editable={dto.canEdit} busy={actions.busy} onChoose={(target) => void actions.command(chapterId, run.revision, { type: "target", id: part.id, target })} hint="O capítulo passa a citar este registro. O texto dele continua como está." />
                            </div>
                        ))}
                    </section>
                )}
                {held && <Warning>Esta divisão mexeria em sessões que já têm roteiro ou estão ligadas a outro capítulo. Escolha outra em Revisar detalhes.</Warning>}
            </DecisionBody>
        </ProposalTextProvider>
    )
}

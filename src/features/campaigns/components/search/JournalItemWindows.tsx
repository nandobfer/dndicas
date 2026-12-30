import { useEffect, useId, useState } from "react"
import { dismissPending, resumePending, type WindowTarget } from "@/features/desktop/windows/coordinator"
import { useCampaignJournalNote, useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { useCampaignJournalEntry } from "../../hooks/useJournalMentions"
import { journalTargetOf, JournalWindowContent, useJournalWindows } from "../../hooks/useJournalWindows"
import { closeJournalItem, type JournalItem } from "../../journal/item-windows"
import type { CampaignJournalTarget } from "../../journal/links"
import { PreparationWindow } from "../table/PreparationWindow"

/** Janelas dos itens do Diário na mesa do aplicativo, e as que a organização salva pede de volta. */
export default function JournalItemWindows({ campaignId, items, pending, aside }: { campaignId: string; items: readonly JournalItem[]; pending: readonly WindowTarget[]; aside: number }) {
    return (
        <>
            {items.map((item) => (
                <Item key={item.id} item={item} aside={aside} />
            ))}
            {pending.map(({ key }) => (
                <Restored key={key} campaignId={campaignId} saved={key} />
            ))}
        </>
    )
}

function Item({ item: { id, campaignId, key, target, attention }, aside }: { item: JournalItem; aside: number }) {
    const [title, rename] = useState("Diário da campanha")
    const close = () => closeJournalItem(id)
    return (
        <PreparationWindow size="library" detach={{ kind: "journal-item", key }} title={title} attention={attention} aside={aside} close={close}>
            <JournalWindowContent campaignId={campaignId} id={id} target={target} onTitle={rename} onRemoved={close} />
        </PreparationWindow>
    )
}

function Restored({ campaignId, saved }: { campaignId: string; saved: string }) {
    const target = journalTargetOf(saved)
    useEffect(() => {
        if (!target) dismissPending(saved)
    }, [target, saved])
    return target && <Allowed campaignId={campaignId} saved={saved} target={target} />
}

/** Lê o item antes de abrir: sem acesso, a janela nem chega a aparecer. */
function Allowed({ campaignId, saved, target }: { campaignId: string; saved: string; target: CampaignJournalTarget }) {
    const opening = useId()
    const open = useJournalWindows(campaignId)
    const summary = useCampaignJournalSummary(campaignId, true, opening)
    const entry = useCampaignJournalEntry(campaignId, "entryId" in target ? target.entryId : "", opening)
    const note = useCampaignJournalNote(campaignId, "noteId" in target ? target.noteId : null, opening)
    const item = "entryId" in target ? entry : "noteId" in target ? note : summary
    const refused = summary.isError || item.isError,
        allowed = !refused && !!summary.data && !!item.data
    useEffect(() => {
        if (refused || (allowed && !resumePending(saved) && !open(target))) dismissPending(saved)
        // Uma decisão por leitura: abrir muda as funções, não a resposta.
    }, [refused, allowed]) // eslint-disable-line react-hooks/exhaustive-deps
    return null
}

"use client"

import { useState } from "react"
import { motion } from "framer-motion"
import { Pencil, ScrollText, Send } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { hasStateFields, JOURNAL_STATE_FIELDS, StateCard, useStateItemVariants, type JournalStateFieldsValue } from "@/features/campaign-shared/journal/StateCard"
import { rarityColors } from "@/lib/config/colors"
import { JOURNAL_LIMITS } from "../../journal/constants"
import type { JournalMentionDto, JournalSummaryDto } from "../../journal/types"
import { isJournalConflict, toastJournalConflict, useCampaignJournalActions } from "../../hooks/useCampaignJournal"
import { JournalMarkdownEditor } from "./editor/JournalMarkdownEditor"
import { StackedDetails } from "./entity/entity-context"
import { JournalBody } from "./JournalBody"
import { CampaignJournalTargetLink } from "./journal-navigation"
import { useCloseGuard } from "@/features/desktop/windows/close-guard"
import { useUpdateHold } from "@/features/desktop/update-activity"

/**
 * Situação atual publicada (um único estado para o grupo) e as missões ativas; o mestre edita o rascunho e publica.
 * Com `preparing`, o card mostra o rascunho do mestre e diz se o grupo já o vê.
 */
export function JournalStateAside({ summary, color, preparing = false }: { summary: JournalSummaryDto; color: string; preparing?: boolean }) {
    const itemVariants = useStateItemVariants()
    const [editing, setEditing] = useState(false)
    const actions = useCampaignJournalActions(summary.campaignId)
    const draft = summary.canEdit ? summary.state.draft : undefined
    // Vale também na campanha arquivada, em que o rascunho é só consulta.
    const working = preparing ? summary.state.draft : undefined
    const published = hasStateFields(summary.state)
    const badge = working ? (
        <RarityChip color={!published ? rarityColors.common : working.dirty ? rarityColors.legendary : rarityColors.uncommon}>{!published ? "Só na preparação" : working.dirty ? "Alterações não publicadas" : "Publicado"}</RarityChip>
    ) : draft?.dirty ? (
        <RarityChip color={rarityColors.legendary}>Rascunho não publicado</RarityChip>
    ) : undefined
    const quests = summary.activeQuests.length > 0 && (
        <motion.div variants={itemVariants} className="space-y-1.5 border-t border-white/10 pt-3" data-testid="journal-active-quests">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-white/50">
                <ScrollText className="h-3.5 w-3.5" aria-hidden /> Missões ativas
            </p>
            <ul className="space-y-1 text-sm">
                {summary.activeQuests.map((quest) => (
                    <li key={quest.id}>
                        <CampaignJournalTargetLink campaignId={summary.campaignId} target={{ entryId: quest.id, kind: "quest" }} className="text-white/85 hover:text-white hover:underline">
                            {quest.title}
                        </CampaignJournalTargetLink>
                    </li>
                ))}
            </ul>
        </motion.div>
    )
    return (
        <>
            <StateCard
                state={working ?? summary.state}
                color={color}
                renderText={(text) => (
                    <JournalBody campaignId={summary.campaignId} mentions={summary.state.mentions} catalogImages={summary.state.catalogImages}>
                        {text}
                    </JournalBody>
                )}
                emptyText={
                    working && published
                        ? "O rascunho está vazio, mas o grupo ainda vê a situação publicada."
                        : draft && hasStateFields(draft)
                          ? "O rascunho está salvo, mas o grupo ainda não o vê. Publique quando estiver pronto."
                          : summary.canEdit
                            ? "Nada publicado ainda. Escreva a cena, o local e a decisão aguardada para o grupo."
                            : "O mestre ainda não publicou a situação atual da campanha."
                }
                badge={badge}
                extra={quests || undefined}
                collapsible
                headerActions={
                    draft && summary.status === "active" ? (
                        <div className="flex gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label="Editar situação atual">
                                <Pencil aria-hidden />
                            </Button>
                            {draft.dirty && (
                                <Button size="sm" variant="ghost" onClick={() => actions.publishState.mutate({ revision: draft.revision }, { onError: toastJournalConflict })} disabled={actions.publishState.isPending} aria-label="Publicar situação atual">
                                    <Send aria-hidden />
                                </Button>
                            )}
                        </div>
                    ) : undefined
                }
            />
            {editing && draft && <JournalStateEditor campaignId={summary.campaignId} draft={draft} mentions={summary.state.mentions} catalogImages={summary.state.catalogImages} onClose={() => setEditing(false)} />}
        </>
    )
}

interface StateEditorProps {
    campaignId: string
    draft: NonNullable<JournalSummaryDto["state"]["draft"]>
    mentions: readonly JournalMentionDto[]
    catalogImages?: Record<string, string>
    onClose: () => void
}

export function JournalStateEditor(props: StateEditorProps) {
    return (
        <StackedDetails editing>
            <StateForm {...props} />
        </StackedDetails>
    )
}

function StateForm({ campaignId, draft, mentions, catalogImages, onClose }: StateEditorProps) {
    const actions = useCampaignJournalActions(campaignId)
    const initial: JournalStateFieldsValue = { scene: draft.scene, location: draft.location, situation: draft.situation, pendingDecision: draft.pendingDecision }
    const [form, setForm] = useState(initial)
    const [revision, setRevision] = useState(draft.revision)
    const [conflict, setConflict] = useState(false)
    const [discard, setDiscard] = useState(false)
    const changed = JOURNAL_STATE_FIELDS.some((field) => form[field.key] !== initial[field.key])
    useUpdateHold("journal", changed)
    const [leaving, setLeaving] = useCloseGuard(changed)
    const close = () => (changed ? setDiscard(true) : onClose())
    const save = (publish: boolean) =>
        actions.saveState.mutate(
            { revision, input: form },
            {
                onSuccess: (state) => {
                    if (publish && state.draft) actions.publishState.mutate({ revision: state.draft.revision }, { onSuccess: onClose, onError: toastJournalConflict })
                    else onClose()
                },
                onError: (error) => setConflict(isJournalConflict(error)),
            },
        )
    const tooLong = JOURNAL_STATE_FIELDS.some((field) => form[field.key].length > JOURNAL_LIMITS.stateField)
    const pending = actions.saveState.isPending || actions.publishState.isPending
    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="lg" className="max-h-[90dvh] overflow-auto" data-testid="journal-state-editor">
                <GlassModalTitle>Situação atual</GlassModalTitle>
                <GlassModalDescription>O grupo vê a versão publicada; o rascunho fica só com você até publicar.</GlassModalDescription>
                <div className="mt-4 space-y-3">
                    {JOURNAL_STATE_FIELDS.map((field) => (
                        <JournalMarkdownEditor key={field.key} campaignId={campaignId} id={`journal-state-${field.key}-input`} label={field.label} compact maxLength={JOURNAL_LIMITS.stateField} mentions={mentions} catalogImages={catalogImages} value={form[field.key]} onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))} />
                    ))}
                    {conflict && (
                        <p className="text-xs text-amber-300" role="alert">
                            A situação mudou em outra aba. Seu texto continua aqui.{" "}
                            <button type="button" className="underline" onClick={() => (setRevision(draft.revision), setConflict(false))}>
                                Salvar por cima da versão atual
                            </button>
                        </p>
                    )}
                </div>
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={close} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button variant="outline" onClick={() => save(false)} disabled={pending || tooLong}>
                        Salvar rascunho
                    </Button>
                    <Button onClick={() => save(true)} disabled={pending || tooLong}>
                        Salvar e publicar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog open={discard || !!leaving} onOpenChange={(open) => !open && (setDiscard(false), setLeaving(null))} title="Descartar alterações?" description="O que você mudou na situação atual será perdido." confirmLabel="Descartar" variant="destructive" onConfirm={() => (onClose(), leaving?.())} />
        </GlassModal>
    )
}

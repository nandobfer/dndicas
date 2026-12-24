"use client"

import { useId, useState } from "react"
import { ChevronDown, EyeOff, History, Lightbulb, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { apiErrorMessage } from "@/lib/api"
import { rarityColors } from "@/lib/config/colors"
import { cn } from "@/lib/utils"
import { useCampaignJournalSummary } from "../../../hooks/useCampaignJournal"
import { useEntryKnowledge, useKnowledgeActions } from "../../../hooks/useCampaignKnowledge"
import { KNOWLEDGE_ACTION_LABELS, KNOWLEDGE_KIND_LABELS, KNOWLEDGE_SHOWN_LABELS, KNOWLEDGE_STANCE_LABELS, KNOWLEDGE_TRUTH_LABELS, PARTY, type EntryKnowledgeDto, type KnowledgeTruth, type MasterKnowledgeDto } from "../../../journal/knowledge"
import { recipientName } from "../../../journal/knowledge-form"
import type { JournalMemberOption } from "../../../journal/types"
import { WindowSkeleton } from "../../window"
import { JournalMentionBadge } from "../entity/JournalMentionBadge"
import { JournalBody } from "../JournalBody"
import { KnowledgeDialog } from "./KnowledgeDialog"
import { exact, sessionDay } from "./KnowledgeList"
import { MARKED } from "../../../hooks/useMarkedPlace"
import { markOf } from "../../../world/links"
import { usePreparationNavigation } from "../../preparation/preparation-navigation"

const TRUTH_COLORS: Record<KnowledgeTruth, string> = { true: rarityColors.uncommon, false: rarityColors.artifact, unknown: rarityColors.common }

/** "O que se sabe" (DND-142), no cartão do mestre: quem sabe o quê, a verdade e as mudanças. Só busca quando aberto. */
export function MasterKnowledge({ campaignId, entryId, count }: { campaignId: string; entryId: string; count: number }) {
    const id = useId()
    const location = usePreparationNavigation()?.location
    // Pedida a partir de outra tela, a lista já abre para mostrar a informação.
    const asked = location?.record === entryId && location.mark?.startsWith("knowledge:") ? location.mark : null
    const [open, setOpen] = useState(asked !== null)
    const [before, setBefore] = useState(asked)
    if (asked !== before) {
        setBefore(asked)
        if (asked) setOpen(true)
    }
    const [editing, setEditing] = useState<MasterKnowledgeDto | "new" | null>(null)
    const query = useEntryKnowledge(campaignId, entryId, open)
    const members = useCampaignJournalSummary(campaignId, open).data?.members ?? []
    const { data } = query
    const total = data?.items.length ?? count
    return (
        <section aria-label="O que se sabe" className="rounded-xl border border-white/10 bg-white/[0.03]">
            <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-sm pointer-coarse:min-h-11">
                <Lightbulb className="size-4 text-primary" aria-hidden />
                <span className="mr-auto font-medium">O que se sabe</span>
                {total > 0 && <span className="text-xs text-white/60">{total === 1 ? "1 informação" : `${total} informações`}</span>}
                <ChevronDown className={cn("size-4 text-white/60 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
            </button>
            {open && (
                <div id={id} className="space-y-3 border-t border-white/10 p-3">
                    {query.isError && !data ? (
                        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="mr-auto">{apiErrorMessage(query.error, "Não foi possível carregar o que se sabe.")}</span>
                            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
                                Tentar de novo
                            </Button>
                        </div>
                    ) : !data ? (
                        <WindowSkeleton rows={2} />
                    ) : (
                        <>
                            {!data.items.length && <p className="text-sm text-white/60">Nada registrado. Revele um fato, uma identidade ou uma descoberta a quem você escolher.</p>}
                            <ul className="space-y-3">
                                {data.items.map((item) => (
                                    <Item key={item.id} campaignId={campaignId} item={item} members={members} readers={data.readers} onEdit={() => setEditing(item)} />
                                ))}
                            </ul>
                            {data.known.length > 0 && (
                                <div className="space-y-2 border-t border-white/10 pt-3">
                                    <p className="text-xs font-semibold text-white/70">O que sabe sobre outros</p>
                                    <ul className="space-y-2 text-sm">
                                        {data.known.map((row) => (
                                            <li key={row.id} className="space-y-0.5">
                                                <p className="flex flex-wrap items-center gap-1.5">
                                                    <span className="text-xs text-white/60">{KNOWLEDGE_STANCE_LABELS[row.stance]}</span>
                                                    <JournalMentionBadge campaignId={campaignId} id={row.entry.id} kind={row.entry.kind} label={row.entry.title} />
                                                </p>
                                                {row.text && <p className="break-words text-white/80">{row.text}</p>}
                                                {row.note && <p className="break-words text-xs text-white/60">{row.note}</p>}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
                                <Plus aria-hidden /> Revelar informação
                            </Button>
                        </>
                    )}
                </div>
            )}
            {editing && <KnowledgeDialog campaignId={campaignId} entryId={entryId} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
        </section>
    )
}

function Item({ campaignId, item, members, readers, onEdit }: { campaignId: string; item: MasterKnowledgeDto; members: readonly JournalMemberOption[]; readers: EntryKnowledgeDto["readers"]; onEdit: () => void }) {
    const [history, setHistory] = useState(false)
    const [asking, ask] = useState<"revoke" | "remove" | null>(null)
    const name = (to: string) => recipientName(to, members)
    const told = ({ how, session, by, at }: Omit<MasterKnowledgeDto["grants"][number], "to" | "also">) => [how, session ? sessionDay(session) : `Registrada em ${exact(at)}`, by.length ? `por ${by.map(name).join(", ")}` : null].filter(Boolean).map((part) => ` · ${part}`)
    return (
        <li className={cn(MARKED, "space-y-2 rounded-lg border border-white/10 p-3")} data-mark={markOf("knowledge", item.id)} data-testid={`master-knowledge-${item.id}`}>
            <div className="flex flex-wrap items-center gap-1.5">
                <RarityChip color={rarityColors.rare}>{KNOWLEDGE_KIND_LABELS[item.kind]}</RarityChip>
                <RarityChip color={TRUTH_COLORS[item.truth]}>{KNOWLEDGE_TRUTH_LABELS[item.truth]}</RarityChip>
                {item.shown !== "confirmed" && <span className="text-xs text-white/60">Mostrada como {KNOWLEDGE_SHOWN_LABELS[item.shown].toLowerCase()}</span>}
                {item.believer && <JournalMentionBadge campaignId={campaignId} id={item.believer.id} kind={item.believer.kind} label={item.believer.title} />}
            </div>
            {item.identity && <p className="break-words text-sm">{item.identityName ? <>Identidade: <strong>{item.identityName}</strong></> : <span className="text-amber-200">O nome revelado não existe mais: ninguém o recebe.</span>}</p>}
            {item.identityName && item.identityNow && <p className="break-words text-xs text-amber-200">A entrada agora se chama “{item.identityNow}”. Quem recebeu continua lendo o nome revelado; use Corrigir para trocar.</p>}
            {item.text && (
                <JournalBody campaignId={campaignId} mentions={item.mentions}>
                    {item.text}
                </JournalBody>
            )}
            {item.grants.length ? (
                <ul className="space-y-1 text-xs text-white/70" aria-label="Quem recebeu">
                    {item.grants.map((grant) => (
                        <li key={grant.to} className="break-words">
                            <span className="font-semibold text-white">{name(grant.to)}</span>
                            {told(grant)}
                            {item.waiting.includes(grant.to) && <span className="text-amber-200"> · Ainda não vê esta entrada</span>}
                            {grant.also?.map((other, index) => (
                                <p key={index} className="text-white/60">
                                    Também registrada{told(other)}
                                </p>
                            ))}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-xs text-white/60">Só você sabe.</p>
            )}
            {item.npcs.length > 0 && (
                <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/70" aria-label="Quem mais sabe na história">
                    {item.npcs.map(({ entry, stance, note }) => (
                        <li key={entry.id} className="inline-flex flex-wrap items-center gap-1">
                            <JournalMentionBadge campaignId={campaignId} id={entry.id} kind={entry.kind} label={entry.title} /> {KNOWLEDGE_STANCE_LABELS[stance].toLowerCase()}
                            {note && `: ${note}`}
                        </li>
                    ))}
                </ul>
            )}
            <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" onClick={onEdit}>
                    <Pencil aria-hidden /> Corrigir
                </Button>
                {item.grants.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => ask("revoke")}>
                        <EyeOff aria-hidden /> Retirar
                    </Button>
                )}
                <Button size="sm" variant="ghost" aria-expanded={history} onClick={() => setHistory(!history)}>
                    <History aria-hidden /> Histórico
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => ask("remove")}>
                    <Trash2 aria-hidden /> Excluir
                </Button>
            </div>
            {history && (
                <ol className="space-y-2 border-t border-white/10 pt-2 text-xs text-white/70" aria-label="Histórico">
                    {item.history.map((row, index) => (
                        <li key={index} className="space-y-0.5">
                            <p>
                                <span className="font-semibold text-white">{KNOWLEDGE_ACTION_LABELS[row.action]}</span> · {new Date(row.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · {row.by}
                            </p>
                            {row.added.length > 0 && <p>Passou a saber: {row.added.map(name).join(", ")}</p>}
                            {row.removed.length > 0 && <p>Deixou de ver: {row.removed.map(name).join(", ")}</p>}
                            {row.text !== undefined && <p className="whitespace-pre-wrap break-words text-white/60">Antes: {row.text || "sem texto"}</p>}
                        </li>
                    ))}
                </ol>
            )}
            {asking === "revoke" && <RevokeDialog campaignId={campaignId} item={item} members={members} readers={readers} onClose={() => ask(null)} />}
            {asking === "remove" && <RemoveDialog campaignId={campaignId} item={item} onClose={() => ask(null)} />}
        </li>
    )
}

/** A revisão vista ao abrir. Num conflito, a lista atrás já traz a atual, e o mestre confirma de novo. */
function useSeen(item: MasterKnowledgeDto) {
    const [seen, setSeen] = useState(item.revision)
    const [conflict, setConflict] = useState(false)
    return { conflict, setConflict, target: { id: item.id, revision: seen }, accept: () => (setSeen(item.revision), setConflict(false)), fresh: item.revision !== seen }
}
const Changed = () => (
    <p role="alert" className="text-sm text-amber-200">
        Esta informação mudou em outra aba e nada foi alterado. Confira de novo antes de confirmar.
    </p>
)

function RevokeDialog({ campaignId, item, members, readers, onClose }: { campaignId: string; item: MasterKnowledgeDto; members: readonly JournalMemberOption[]; readers: EntryKnowledgeDto["readers"]; onClose: () => void }) {
    const id = useId()
    const actions = useKnowledgeActions(campaignId, item.entryId)
    const seen = useSeen(item)
    const party = item.grants.some(({ to }) => to === PARTY)
    // Do que é do grupo todo, dá para tirar só alguns: cada jogador de hoje é uma opção.
    const reached = party && members.length ? members.map(({ memberId }) => memberId) : item.grants.map(({ to }) => to)
    const [from, setFrom] = useState<string[] | null>(null)
    const chosen = from ? reached.filter((to) => from.includes(to)) : reached
    const everyone = chosen.length === reached.length
    // Dá para retirar de quem não lê hoje, mas ele não perde nada: só conta quem tem acesso à campanha e à entrada.
    const reading = item.identity && !item.identityName && !item.text ? [] : reached.filter((to) => members.some((member) => member.memberId === to && !member.blocked) && (!readers || readers.includes(to)))
    const lost = reading.filter((to) => chosen.includes(to)).length
    const kept = reading.length - lost
    const rows = [...(party && members.length ? [{ to: PARTY, on: everyone, next: (on: boolean) => (on ? reached : []) }] : []), ...reached.map((to) => ({ to, on: chosen.includes(to), next: (on: boolean) => (on ? [...chosen, to] : chosen.filter((other) => other !== to)) }))]
    const confirm = async () => {
        if (seen.conflict) return seen.accept()
        const result = await actions.revoke(seen.target, everyone ? "all" : chosen)
        if (result === "ok") onClose()
        else seen.setConflict(result === "conflict")
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Retirar a informação?"
            description="Ela some do diário, da busca, da linha do tempo e das épocas anteriores de quem você marcar. O que alguém já leu não dá para tirar."
            confirmLabel={seen.conflict ? "Usar a versão atual" : "Retirar"}
            variant="destructive"
            pending={actions.busy}
            confirmDisabled={!chosen.length || (seen.conflict && !seen.fresh)}
            onConfirm={() => void confirm()}
        >
            <div className="space-y-2">
                {seen.conflict && <Changed />}
                <ul className="space-y-1" aria-label="Quem deixa de ver">
                    {rows.map(({ to, on, next }) => (
                        <li key={to} className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
                            <Checkbox id={`${id}-${to}`} checked={on} onCheckedChange={(value) => setFrom(next(value === true))} />
                            <label htmlFor={`${id}-${to}`} className="cursor-pointer">
                                {recipientName(to, members)}
                            </label>
                            {members.length > 0 && to !== PARTY && !reading.includes(to) && <span className="text-xs text-white/60">não lê hoje</span>}
                        </li>
                    ))}
                </ul>
                {members.length > 0 && (
                    <p role="status" className="text-xs text-white/70">
                        {lost === 0 ? "Nenhum jogador perde o acesso" : lost === 1 ? "1 jogador perde o acesso" : `${lost} jogadores perdem o acesso`} e {kept === 1 ? "1 mantém" : `${kept} mantêm`}.
                        {party && !everyone && chosen.length > 0 && " Quem entrar na campanha depois não recebe mais."}
                    </p>
                )}
            </div>
        </ConfirmDialog>
    )
}

function RemoveDialog({ campaignId, item, onClose }: { campaignId: string; item: MasterKnowledgeDto; onClose: () => void }) {
    const actions = useKnowledgeActions(campaignId, item.entryId)
    const seen = useSeen(item)
    const confirm = async () => {
        if (seen.conflict) return seen.accept()
        const result = await actions.remove(seen.target)
        if (result === "ok") onClose()
        else seen.setConflict(result === "conflict")
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title="Excluir a informação?" description="Ela sai do seu diário e do de quem a recebeu, com a verdade e as anotações." confirmLabel={seen.conflict ? "Usar a versão atual" : "Excluir"} variant="destructive" pending={actions.busy} confirmDisabled={seen.conflict && !seen.fresh} onConfirm={() => void confirm()}>
            {seen.conflict && <Changed />}
        </ConfirmDialog>
    )
}

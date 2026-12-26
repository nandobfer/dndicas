"use client"
import { useState } from "react"
import { ChevronDown, Pencil, Trash2, Undo2, UserPlus, UserRoundCheck } from "lucide-react"
import { randomId } from "@/lib/random-id"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { GlassSheetCard } from "@/components/ui/glass-sheet-card"
import { cn } from "@/core/utils"
import { AssistedSheetCreationModal } from "@/features/character-sheets/components/assisted-sheet-creation-modal"
import { characterOptionsOf } from "../../../character-options"
import { usePregenDrafts } from "../../../hooks/usePregenDrafts"
import { usePregens, type Pregen } from "../../../hooks/usePregens"
import type { PregenPart } from "../../../pregens/constants"
import type { Campaign } from "../../../types"
import { CheckboxField } from "../../CheckboxField"
import { CampaignSheetEditor } from "../CampaignSheetEditor"
import { CharactersSkeleton } from "../PreparationSkeletons"
import { PreparationState, preparationStatus } from "../PreparationState"
import { PreparationToolbar } from "../PreparationToolbar"
import { SheetSourcePicker } from "../SheetSourcePicker"
import { CharacterOptions } from "./CharacterOptions"
import { RedoMenu } from "./PregenDraftCard"
import { PregenDrafts, RedoDialog } from "./PregenDrafts"
import { PregenGenerateDialog } from "./PregenGenerateDialog"
import { useExposure } from "./useExposure"

/** O banco do mestre: cria ou copia personagens, edita e decide quais os jogadores veem. */
export function PregenBank({
    campaign,
    paused,
    active,
    release,
}: {
    campaign: Campaign
    paused: boolean
    active: boolean
    /** Abre a confirmação que solta a vaga. Ausente quando a ficha escolhida ainda não chegou à tela. */
    release: (characterId: string) => (() => void) | undefined
}) {
    const { query, rows, save, pending } = usePregens(campaign, { active, paused })
    /** Uma aventura guarda os personagens para as campanhas que nascem dela: ninguém os escolhe ali, e a IA cria nas campanhas (DND-179). */
    const adventure = campaign.kind === "adventure"
    const drafts = usePregenDrafts(campaign, { active: active && !adventure, paused })
    const { guard, dialog } = useExposure()
    const [redoing, redo] = useState<{ id: string; part: PregenPart }>()
    const [modal, setModal] = useState<"create" | "pick" | "generate">(),
        [operation, setOperation] = useState(""),
        [open, setOpen] = useState<string>(),
        [removing, remove] = useState<Pregen>()
    const editable = campaign.status === "active",
        current = rows.find((p) => p._id === open)
    const offered = rows.filter((p) => p.available).length
    // O que a IA criou e ainda não foi aprovado aparece na revisão.
    const listed = rows.filter((p) => !p.review)
    const made = drafts.query.data
    const reviewing = !!made && (made.batches.length > 0 || made.drafts.some((draft) => !draft.approved))
    const draftOf = (p: Pregen) => made?.drafts.find((draft) => draft.pregenId === p._id && draft.approved && !draft.busy)
    const redone = made?.drafts.find((draft) => draft.id === redoing?.id)
    const status = preparationStatus({ loading: query.isLoading, error: query.isError, count: rows.length, filtered: false })
    const begin = (mode: "create" | "pick") => {
        setOperation(randomId())
        setModal(mode)
    }
    const created = (sheet: { _id: string }) => {
        setModal(undefined)
        setOpen(sheet._id)
    }
    const offer = (p: Pregen, available: boolean) =>
        void guard((confirmed) => save({ suffix: `/${p._id}/available`, method: "PATCH", body: { available }, revision: p.revision, confirmed })).catch(() => undefined)
    const holder = (p: Pregen) => campaign.members.find((m) => m.id === p.claimedBy)?.name ?? "um participante"
    return (
        <section data-pregens tabIndex={-1} aria-label="Banco de personagens preparados" className="scroll-mt-24 space-y-3 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <PreparationToolbar
                icon={UserRoundCheck}
                title="Personagens preparados"
                count={status === "ready" ? rows.length : undefined}
                refreshing={query.isFetching && !query.isLoading}
                filters={!adventure && status === "ready" && <span className="text-sm tabular-nums text-white/70">{offered} {offered === 1 ? "disponível" : "disponíveis"} para os jogadores</span>}
                actions={
                    editable && (
                        <GlassDropdownMenu>
                            <GlassDropdownMenuTrigger asChild>
                                <GlassButton size="sm">
                                    <UserPlus className="size-4" aria-hidden />
                                    Adicionar ao banco
                                    <ChevronDown className="size-3.5 opacity-70" aria-hidden />
                                </GlassButton>
                            </GlassDropdownMenuTrigger>
                            <GlassDropdownMenuContent align="end">
                                {!adventure && <GlassDropdownMenuItem disabled={!made} onSelect={() => setModal("generate")}>Criar com IA</GlassDropdownMenuItem>}
                                <GlassDropdownMenuItem onSelect={() => begin("create")}>Criar para o banco</GlassDropdownMenuItem>
                                <GlassDropdownMenuItem onSelect={() => begin("pick")}>Copiar uma ficha minha</GlassDropdownMenuItem>
                            </GlassDropdownMenuContent>
                        </GlassDropdownMenu>
                    )
                }
            />
            {adventure ? <p className="text-sm text-white/60">Vão junto com a aventura, com a vaga livre. Em cada campanha, você decide quais os jogadores veem.</p> : editable && <CharacterOptions campaign={campaign} disabled={paused} />}
            {!adventure && rows.length > 0 && (
                <p className="text-sm text-white/60">
                    Ao disponibilizar, os jogadores veem a ficha inteira, inclusive a história e as anotações. O guia em “Só quem jogar” chega a quem escolher, e “Só você” não chega a ninguém. Rascunhos
                    só aparecem para você.
                </p>
            )}
            {!adventure && offered > 0 && !characterOptionsOf(campaign.characterOptions).pregens && (
                <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                    Os jogadores não veem estes personagens: ligue “Escolher um personagem preparado”.
                </p>
            )}
            {!adventure && <PregenDrafts state={drafts} paused={paused} open={(id) => (rows.some((p) => p._id === id) ? () => setOpen(id) : undefined)} />}
            {(listed.length > 0 || status !== "ready") && !(reviewing && status === "empty") && <PreparationState
                status={status}
                loading={<CharactersSkeleton />}
                error={{
                    title: "Não foi possível carregar os personagens preparados.",
                    description: "Verifique a conexão e tente de novo.",
                    onRetry: () => void query.refetch(),
                    retrying: query.isFetching,
                }}
                empty={{
                    icon: UserRoundCheck,
                    title: "Nenhum personagem preparado.",
                    description: editable
                        ? "Deixe personagens prontos para os jogadores escolherem. Cada um só pode ficar com uma pessoa."
                        : adventure ? "A aventura está arquivada: não é possível preparar personagens." : "A campanha está encerrada: não é possível preparar personagens.",
                    action: editable ? { label: "Preparar o primeiro", onClick: () => begin("create") } : undefined,
                    secondaryAction: editable && made && !adventure ? { label: "Criar com IA", onClick: () => setModal("generate") } : undefined,
                }}
            >
                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {listed.map((p) => {
                        const free = p.claimedBy && p.characterId ? release(p.characterId) : undefined,
                            draft = draftOf(p)
                        return (
                            <li key={p._id} aria-label={p.name} className="min-w-0">
                                <GlassSheetCard
                                    sheet={p}
                                    showDelete={false}
                                    onOpen={() => setOpen(p._id)}
                                    footer={
                                        <>
                                            {!adventure && <span
                                                className={cn(
                                                    "rounded-full px-2 py-0.5 text-xs font-semibold",
                                                    p.claimedBy ? "bg-primary/25 text-white" : p.available ? "bg-emerald-500/15 text-emerald-300" : "bg-white/10 text-white/70",
                                                )}
                                            >
                                                {p.claimedBy ? `Escolhido por ${holder(p)}` : p.available ? "Disponível" : "Rascunho"}
                                            </span>}
                                            {editable && (
                                                <>
                                                    {!adventure && <CheckboxField
                                                        className="min-h-9 basis-full"
                                                        labelClassName="text-white/80"
                                                        label={`Disponível para os jogadores: ${p.name}`}
                                                        checked={p.available}
                                                        disabled={paused || pending}
                                                        onChange={(on) => offer(p, on)}
                                                    >
                                                        Disponível para os jogadores
                                                    </CheckboxField>}
                                                    <GlassButton size="sm" variant="secondary" className="min-h-9 gap-1.5" aria-label={`Editar ${p.name}`} onClick={() => setOpen(p._id)}>
                                                        <Pencil className="size-4" aria-hidden />
                                                        Editar
                                                    </GlassButton>
                                                    {draft && !draft.locked && <RedoMenu draft={draft} images={made!.images} disabled={paused || drafts.busy} onRedo={(part) => redo({ id: draft.id, part })} />}
                                                    {p.claimedBy ? (
                                                        <GlassButton size="sm" variant="secondary" className="min-h-9 gap-1.5" aria-label={`Liberar a vaga de ${p.name}`} disabled={paused || !free} onClick={free}>
                                                            <Undo2 className="size-4" aria-hidden />
                                                            Liberar vaga
                                                        </GlassButton>
                                                    ) : (
                                                        <GlassButton size="sm" variant="danger" className="min-h-9 gap-1.5" aria-label={`Remover ${p.name} do banco`} disabled={paused || pending} onClick={() => remove(p)}>
                                                            <Trash2 className="size-4" aria-hidden />
                                                            Remover
                                                        </GlassButton>
                                                    )}
                                                </>
                                            )}
                                        </>
                                    }
                                />
                            </li>
                        )
                    })}
                </ul>
            </PreparationState>}
            {modal === "generate" && made && <PregenGenerateDialog campaign={campaign} dto={made} generate={drafts.generate} busy={drafts.busy} onClose={() => setModal(undefined)} />}
            {redoing && redone && (
                <RedoDialog
                    draft={redone}
                    part={redoing.part}
                    pending={drafts.busy}
                    onClose={() => redo(undefined)}
                    onConfirm={(guidance) => void drafts.redo(redone, redoing.part, guidance).then((saved) => saved && redo(undefined))}
                />
            )}
            {modal === "create" && (
                <AssistedSheetCreationModal
                    open
                    onOpenChange={(v) => {
                        if (!v && !pending) setModal(undefined)
                    }}
                    save={(input) => save({ body: { operation, ...input } })}
                    onCreated={created}
                />
            )}
            {modal === "pick" && (
                <SheetSourcePicker
                    campaign={campaign}
                    title="Copiar uma ficha para o banco"
                    description="O banco recebe uma cópia, como rascunho. A sua ficha original não muda."
                    confirmLabel="Copiar para o banco"
                    pending={pending}
                    close={() => setModal(undefined)}
                    choose={(s) =>
                        void save({ body: { operation, sourceSheetId: s._id } })
                            .then(created)
                            .catch(() => undefined)
                    }
                />
            )}
            {removing && (
                <ConfirmDialog
                    open
                    onOpenChange={() => remove(undefined)}
                    title={`Remover ${removing.name} do banco?`}
                    description="Os jogadores deixam de ver este personagem. A ficha de onde ele foi copiado e as cópias já usadas não mudam."
                    confirmLabel="Remover do banco"
                    variant="destructive"
                    pending={pending}
                    onConfirm={() =>
                        void save({ suffix: `/${removing._id}`, method: "DELETE", revision: removing.revision })
                            .then(() => remove(undefined))
                            .catch(() => undefined)
                    }
                />
            )}
            {current && (
                <CampaignSheetEditor
                    key={current._id}
                    campaign={campaign}
                    card={current}
                    kind="pregens"
                    paused={paused || query.isError}
                    description={
                        adventure ? "Personagem da aventura. As campanhas já criadas não mudam." : current.available
                            ? "Personagem do banco. Quem já o escolheu não recebe as mudanças."
                            : current.review
                              ? "Personagem em revisão: só você vê."
                              : "Personagem do banco, em rascunho: só você vê."
                    }
                    close={() => setOpen(undefined)}
                />
            )}
            {dialog}
        </section>
    )
}

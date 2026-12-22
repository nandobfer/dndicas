"use client"
import { useState, useEffect, useRef } from "react"
import { toast } from "sonner"
import { randomId } from "@/lib/random-id"
import { GlassButton } from "@/components/ui/glass-button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassNumberInput } from "@/components/ui/glass-number-input"
import { SearchInput } from "@/components/ui/search-input"
import { NpcFormModal } from "@/features/monsters/components/npc-form-modal"
import { useInfiniteNpcs } from "@/features/monsters/api/npcs-queries"
import {
    AddNpcMenu,
    MonsterPickerModal,
    InitialHpModal,
    RoomNpcRow,
    RemoveNpcDialog,
    type NpcRow,
    type PickerMode,
} from "@/features/monsters/components/instances"
import type { Monster } from "@/features/monsters/types/monsters.types"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { useNpcDraftImageCleanup } from "../../hooks/useCampaignImageGeneration"
import { AnimatePresence, motion } from "framer-motion"
import { Gamepad2, ImageIcon, MoreHorizontal, Pencil, RefreshCw, SearchX, Shield, TriangleAlert, UserCog } from "lucide-react"
import { Textarea } from "@/core/ui/textarea"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import { ImageSourceDialog, type Destination } from "../media/ImageSourcePicker"
import { usePreparation } from "../../hooks/usePreparation"
import type { Campaign } from "../../types"
import { NpcControlDialog } from "./NpcControlDialog"
import { PreparationToolbar } from "./PreparationToolbar"
import { PreparationState, preparationStatus } from "./PreparationState"
import { NpcsSkeleton } from "./PreparationSkeletons"
import { SheetWorldButton } from "./world/SheetWorldButton"

export interface Npc extends NpcRow {
    source: Monster
    instanceNumber: number
    revision: number
    masterNotes?: string
    controllerMemberId?: string | null
    permissions?: { read: boolean; edit: boolean; move: boolean }
    access: { read: boolean; edit: boolean; move: boolean }
    roll?: DiceRollResponse
    rollId?: string
}
type Draft = { sourceKind: PickerMode | "custom"; monster: Monster; operation: string }
function Notes({ npc, save }: { npc: Npc; save: (text: string, revision: number) => Promise<unknown> }) {
    const [draft, set] = useState<{ value: string; revision: number }>()
    return (
        <div className="space-y-2">
            <label className="block space-y-1.5 text-sm font-medium text-white/80">
                <span>Anotações privadas do mestre</span>
                <Textarea
                    className="min-h-24 bg-black/20"
                    value={draft?.value ?? npc.masterNotes ?? ""}
                    onChange={(e) => set({ value: e.target.value, revision: draft?.revision ?? npc.revision })}
                />
            </label>
            {draft && (
                <GlassButton
                    size="sm"
                    onClick={() =>
                        void save(draft.value, draft.revision)
                            .then(() => set(undefined))
                            .catch(() => undefined)
                    }
                >
                    Salvar anotações
                </GlassButton>
            )}
        </div>
    )
}
function MaximumHp({ value, save, pending }: { value: number; save: (maximum: number) => Promise<unknown>; pending: boolean }) {
    const [draft, setDraft] = useState<number>()
    return (
        <div role="group" aria-label="PV máximos" className="flex flex-wrap items-center gap-2 text-sm font-medium text-white/80">
            PV máximos
            <GlassNumberInput
                min={1}
                value={draft ?? value}
                onChange={(amount) => {
                    if (amount) setDraft(amount)
                }}
            />
            {draft !== undefined && draft !== value && (
                <GlassButton
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                        void save(draft)
                            .then(() => setDraft((current) => (current === draft ? undefined : current)))
                            .catch(() => undefined)
                    }}
                >
                    Salvar máximo
                </GlassButton>
            )}
        </div>
    )
}
export function CampaignNpcs({
    campaign,
    paused,
    only,
    apply,
    active = true,
}: {
    campaign: Campaign
    paused?: boolean
    only?: string
    apply?: (c: import("../../combat/schema").Change) => void
    active?: boolean
}) {
    const { rows, query, save, submit, pending } = usePreparation<Npc>(campaign, "npcs", paused, { active })
    const [portraitOf, choosePortrait] = useState<{ destination: Destination }>()
    const blocked = paused || query.isError
    const owner = campaign.me.role === "owner",
        manage = owner && campaign.status === "active"
    const [search, setSearch] = useState(""),
        [searchKey, resetSearch] = useState(0),
        [expanded, expand] = useState<string | undefined>(only),
        [picker, pick] = useState<PickerMode>(),
        [draft, prepare] = useState<Draft>()
    const [form, edit] = useState<{ draftId: string } | Npc>(),
        [control, delegate] = useState<Npc>(),
        [remove, unlink] = useState<Npc>()
    const portrait = useRef<{ file: File; url: string } | null>(null)
    const roll = useRef<{ operation: string; animationId?: string; previewId?: string } | null>(null)
    const confirming = useRef(false)
    const selection = useRef<{ url: string; body: import("../../media/schema").Selection } | null>(null)
    const [withoutPortrait, offerSkip] = useState<{ method: string; value?: number; rollId?: string }>()
    function clear() {
        selection.current = null
        if (portrait.current) URL.revokeObjectURL(portrait.current.url)
        portrait.current = null
    }
    useEffect(
        () => () => {
            clear()
            roll.current = null
        },
        [],
    )
    useEffect(() => {
        if (!form && !draft) clear()
    }, [form, draft])
    const creating = form && "draftId" in form
    useNpcDraftImageCleanup(campaign, creating ? form.draftId : undefined)
    const current = form && !creating ? rows.find((n) => n.id === form.id) : null
    useEffect(() => {
        if (form && !creating && !current?.access.edit) {
            edit(undefined)
            clear()
        }
    }, [form, creating, current])
    async function saveImage(n: Npc, image?: string) {
        const file = portrait.current
        if (selection.current && selection.current.url === image)
            await save({ suffix: `/${n.id}/portrait`, revision: n.revision, body: selection.current.body })
        else if (file && image === file.url) {
            const body = new FormData()
            body.set("file", file.file)
            await save({ suffix: `/${n.id}/portrait`, revision: n.revision, body })
        } else if (!image && n.source.image) await save({ suffix: `/${n.id}/portrait`, method: "DELETE", revision: n.revision })
        clear()
    }
    async function link(method: string, value?: number, preview = false, rollId?: string, skipPortrait?: true) {
        if (!draft) throw new Error("Escolha uma criatura.")
        const { monster, operation, sourceKind } = draft
        const result = await save({
            body: {
                operation,
                sourceKind,
                method,
                preview: preview || undefined,
                skipPortrait,
                rollId,
                value,
                ...(sourceKind === "custom" ? { statBlock: { ...monster, image: "" } } : { sourceId: monster._id }),
            },
        })
        if (!preview && sourceKind === "custom")
            await saveImage(result, monster.image).catch(() => toast.error("NPC criado. Reenvie o retrato em Editar NPC."))
        return result
    }
    const term = search.trim().toLocaleLowerCase()
    const filtered = rows.filter((n) => (only ? n.id === only : n.source.name.toLocaleLowerCase().includes(term)))
    // Falha transitória com NPCs em cache mantém a lista (e os rascunhos da linha expandida) montada; a perda de acesso zera
    // as linhas no hook e cai no estado de erro.
    const stale = query.isError && rows.length > 0
    const status = preparationStatus({
        loading: query.isLoading,
        error: query.isError && !rows.length,
        count: filtered.length,
        filtered: !only && !!term && !!rows.length,
    })
    const create = () => edit({ draftId: randomId() })
    return (
        <div className="space-y-4 pt-4">
            {!only && (
                <PreparationToolbar
                    icon={Shield}
                    title="NPCs"
                    count={query.isLoading || query.isError ? undefined : rows.length}
                    refreshing={query.isFetching && !query.isLoading}
                    filters={
                        <div className="w-full min-w-44 sm:w-72">
                            <SearchInput key={searchKey} value={search} onChange={setSearch} placeholder="Buscar NPCs da campanha..." aria-label="Buscar NPCs" />
                        </div>
                    }
                    actions={manage && <AddNpcMenu onCreate={create} onPick={pick} />}
                />
            )}
            {stale && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
                >
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <span className="mr-auto">Falha ao consultar NPCs. Salvamento pausado; seus rascunhos foram mantidos.</span>
                    <GlassButton size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}>
                        <RefreshCw className="size-4" aria-hidden />
                        Tentar novamente
                    </GlassButton>
                </div>
            )}
            <PreparationState
                status={status}
                loading={<NpcsSkeleton rows={only ? 1 : 3} />}
                error={{
                    title: "Falha ao consultar NPCs.",
                    description: "Verifique a conexão e tente de novo.",
                    onRetry: () => void query.refetch(),
                    retrying: query.isFetching,
                }}
                empty={
                    only
                        ? { icon: Shield, title: "NPC indisponível.", description: "Ele pode ter sido removido da campanha." }
                        : manage
                          ? {
                                icon: Shield,
                                title: "Nenhum NPC na campanha.",
                                description: "Crie um NPC ou traga um monstro do catálogo ou dos seus NPCs.",
                                action: { label: "Criar o primeiro NPC", onClick: create },
                                secondaryAction: { label: "Do catálogo de monstros", onClick: () => pick("monster") },
                            }
                          : {
                                icon: Shield,
                                title: "Nenhum NPC compartilhado.",
                                description: "Os NPCs aparecem aqui quando o mestre os compartilha com você.",
                            }
                }
                noResults={{
                    icon: SearchX,
                    title: "Nenhum NPC encontrado.",
                    description: `Nenhum NPC corresponde a “${search.trim()}”.`,
                    action: { label: "Limpar busca", onClick: () => {
                            setSearch("")
                            resetSearch((k) => k + 1)
                        }, variant: "outline" },
                }}
            >
                <div className="space-y-3">
                    <AnimatePresence initial={false} mode="popLayout">
                        {filtered.map((n) => {
                            const hp = (body: object) => submit({ method: "PATCH", suffix: `/${n.id}/hp`, body })
                            const controller = owner
                                ? (campaign.members.find((m) => m.id === n.controllerMemberId)?.name ?? "Mestre")
                                : n.access.move
                                  ? "Pode mover o token"
                                  : "Sem controle de movimento"
                            const isOpen = expanded === n.id
                            const details =
                                isOpen && (n.access.edit || owner) ? (
                                    <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                        {n.access.edit && (
                                            <MaximumHp
                                                value={n.hpMax}
                                                pending={pending || blocked}
                                                save={async (hpMax) =>
                                                    apply
                                                        ? apply({ action: "set", fields: { hpMax } })
                                                        : save({ method: "PATCH", suffix: `/${n.id}/hp`, body: { hpMax } })
                                                }
                                            />
                                        )}
                                        {owner &&
                                            (manage ? (
                                                <Notes
                                                    npc={n}
                                                    save={(masterNotes, revision) =>
                                                        save({ method: "PATCH", suffix: `/${n.id}`, revision, body: { masterNotes } })
                                                    }
                                                />
                                            ) : (
                                                n.masterNotes && <p className="whitespace-pre-wrap text-sm text-white/70">{n.masterNotes}</p>
                                            ))}
                                    </div>
                                ) : undefined
                            return (
                                <motion.section
                                    key={n.id}
                                    layout
                                    initial={{ opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, scale: 0.98 }}
                                    transition={{ duration: 0.18, ease: "easeOut" }}
                                    aria-label={n.source.name}
                                >
                                    <RoomNpcRow
                                        campaign
                                        npc={n}
                                        duplicateIndex={n.instanceNumber}
                                        editable={n.access.edit}
                                        isExpanded={isOpen}
                                        isPending={pending}
                                        onToggle={() => expand(isOpen ? undefined : n.id)}
                                        onApplyHpDelta={(_, delta) =>
                                            apply ? apply({ action: delta < 0 ? "damage" : "heal", amount: Math.abs(delta) }) : hp({ delta })
                                        }
                                        onCommitTempHp={(_, hpTemp) => (apply ? apply({ action: "set", fields: { hpTemp } }) : hp({ hpTemp }))}
                                        onRequestRemove={manage ? unlink : undefined}
                                        details={details}
                                        footer={
                                            <>
                                                <span
                                                    className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/70"
                                                    title={owner ? "Quem controla o token" : undefined}
                                                >
                                                    <Gamepad2 className="size-3.5 shrink-0" aria-hidden />
                                                    <span className="truncate">{controller}</span>
                                                </span>
                                                <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                                                    <SheetWorldButton campaign={campaign} sheet={{ kind: "npc", id: n.id, name: n.source.name }} />
                                                    {n.access.edit && (
                                                        <GlassButton size="sm" variant="ghost" onClick={() => edit(n)}>
                                                            <Pencil className="size-4" aria-hidden />
                                                            Editar NPC
                                                        </GlassButton>
                                                    )}
                                                    {manage && (
                                                        <GlassDropdownMenu>
                                                            <GlassDropdownMenuTrigger asChild>
                                                                <GlassButton size="icon" variant="ghost" aria-label={`Mais ações de ${n.source.name}`}>
                                                                    <MoreHorizontal className="size-4" aria-hidden />
                                                                </GlassButton>
                                                            </GlassDropdownMenuTrigger>
                                                            <GlassDropdownMenuContent align="end">
                                                                <GlassDropdownMenuItem onSelect={() => delegate(n)}>
                                                                    <UserCog className="size-4" aria-hidden />
                                                                    Gerenciar controle
                                                                </GlassDropdownMenuItem>
                                                                <GlassDropdownMenuItem
                                                                    onSelect={() =>
                                                                        choosePortrait({
                                                                            destination: {
                                                                                kind: "npcs",
                                                                                target: n.id,
                                                                                current: n.source.image,
                                                                                description: [n.source.name, n.source.type, n.source.size]
                                                                                    .filter(Boolean)
                                                                                    .join(", "),
                                                                                apply: (body) =>
                                                                                    save({ suffix: `/${n.id}/portrait`, body, revision: n.revision }),
                                                                            },
                                                                        })
                                                                    }
                                                                >
                                                                    <ImageIcon className="size-4" aria-hidden />
                                                                    Alterar retrato
                                                                </GlassDropdownMenuItem>
                                                            </GlassDropdownMenuContent>
                                                        </GlassDropdownMenu>
                                                    )}
                                                </div>
                                            </>
                                        }
                                    />
                                </motion.section>
                            )
                        })}
                    </AnimatePresence>
                </div>
            </PreparationState>
            {portraitOf && (
                <ImageSourceDialog campaign={campaign} destination={portraitOf.destination} close={() => choosePortrait(undefined)} />
            )}
            {picker && (
                <MonsterPickerModal
                    campaign
                    mode={picker}
                    useNpcs={useInfiniteNpcs}
                    isOpen
                    onClose={() => pick(undefined)}
                    onSelect={(monster, sourceKind) => {
                        const operation = randomId()
                        prepare({ sourceKind, monster, operation })
                        pick(undefined)
                    }}
                />
            )}
            {form && (creating ? manage : current?.access.edit) && (
                <NpcFormModal
                    isOpen
                    title={creating ? "Criar NPC" : "Editar NPC"}
                    subtitle={
                        blocked
                            ? "Falha ao atualizar a campanha. Salvamento pausado. Seu rascunho foi mantido."
                            : "NPC exclusivo desta campanha."
                    }
                    npc={creating ? null : form.source}
                    portraitPicker={
                        manage
                            ? (description, current, choose) => (
                                  <ImageSourcePicker
                                      campaign={campaign}
                                      to={{
                                          kind: "npcs",
                                          target: creating ? undefined : form.id,
                                          draftId: creating ? form.draftId : undefined,
                                          description,
                                          current,
                                          apply: async (body) => {
                                              clear()
                                              const url = `/api/campaigns/${campaign.id}/media/${body.assetId}/file`
                                              selection.current = { url, body }
                                              choose(url)
                                          },
                                      }}
                                  />
                              )
                            : undefined
                    }
                    isSubmitting={pending || blocked}
                    onClose={() => edit(undefined)}
                    upload={async (file) => {
                        clear()
                        const url = URL.createObjectURL(file)
                        portrait.current = { file, url }
                        return url
                    }}
                    onSave={async (data) => {
                        prepare({ operation: randomId(), sourceKind: "custom", monster: { ...data, _id: "draft" } as Monster })
                    }}
                    onSaveChanges={
                        creating
                            ? undefined
                            : async (changes, image) => {
                                  const updated = await save({
                                      method: "PATCH",
                                      suffix: `/${form.id}`,
                                      revision: form.revision,
                                      body: { statBlock: changes },
                                  })
                                  await saveImage(updated, image).catch(() => toast.error("Ficha salva. Abra a edição para reenviar o retrato."))
                              }
                    }
                />
            )}
            {draft && (
                <InitialHpModal
                    campaign
                    isOpen
                    monster={draft.monster}
                    sourceKind={draft.sourceKind === "monster" ? "monster" : "userNpc"}
                    isPending={pending || blocked}
                    onClose={() => {
                        if (!confirming.current && !withoutPortrait) {
                            roll.current = null
                            clear()
                            prepare(undefined)
                        }
                    }}
                    rollRequest={async () => {
                        const request = { operation: draft.operation }
                        roll.current = request
                        const n = await link("roll", undefined, true)
                        if (!n.roll?.rollId || !n.rollId || roll.current !== request) throw new Error("Rolagem indisponível.")
                        roll.current = { ...request, animationId: n.roll.rollId, previewId: n.rollId }
                        return n.roll
                    }}
                    onConfirm={async (_, __, value, method = "manual", animationId) => {
                        if (blocked || confirming.current || withoutPortrait) return
                        const selected = method === "roll" ? roll.current : null
                        if (
                            method === "roll" &&
                            (!selected?.previewId || selected.operation !== draft.operation || selected.animationId !== animationId)
                        )
                            return
                        confirming.current = true
                        try {
                            await link(method, value, false, selected?.previewId)
                            prepare(undefined)
                        } catch (err) {
                            if (err instanceof Error && err.cause === "PORTRAIT_UNAVAILABLE")
                                offerSkip({ method, value, rollId: selected?.previewId })
                        } finally {
                            confirming.current = false
                            roll.current = null
                        }
                    }}
                />
            )}
            {draft && withoutPortrait && (
                <ConfirmDialog
                    open
                    title="Não foi possível copiar o retrato"
                    description="Você pode voltar e tentar novamente ou vincular sem retrato e adicionar uma imagem depois em Editar NPC."
                    confirmLabel="Vincular sem retrato"
                    pending={pending || blocked}
                    onOpenChange={(open) => {
                        if (!open) offerSkip(undefined)
                    }}
                    onConfirm={async () => {
                        if (confirming.current || blocked) return
                        confirming.current = true
                        try {
                            await link(withoutPortrait.method, withoutPortrait.value, false, withoutPortrait.rollId, true)
                            offerSkip(undefined)
                            prepare(undefined)
                        } catch {
                            /* A mutação informa a falha. */
                        } finally {
                            confirming.current = false
                        }
                    }}
                />
            )}
            {control && (
                <NpcControlDialog
                    campaign={campaign}
                    npc={control}
                    pending={pending}
                    close={() => delegate(undefined)}
                    save={(body) => save({ method: "PUT", suffix: `/${control.id}/control`, revision: control.revision, body })}
                />
            )}
            {remove && (
                <RemoveNpcDialog
                    campaign
                    npc={remove}
                    isPending={pending}
                    onClose={() => unlink(undefined)}
                    onConfirm={() =>
                        void save({ method: "DELETE", suffix: `/${remove.id}`, revision: remove.revision })
                            .then(() => unlink(undefined))
                            .catch(() => undefined)
                    }
                />
            )}
        </div>
    )
}

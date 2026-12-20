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
import { MemberPortraitAvatar } from "@/features/campaign-shared/components/portrait"
import { usePreparation } from "../../hooks/usePreparation"
import type { Campaign } from "../../types"
import { NpcControlDialog } from "./NpcControlDialog"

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
            <label className="block">
                Anotações privadas do mestre
                <textarea
                    className="block w-full rounded-lg bg-black/20 p-2"
                    value={draft?.value ?? npc.masterNotes ?? ""}
                    onChange={(e) => set({ value: e.target.value, revision: draft?.revision ?? npc.revision })}
                />
            </label>
            {draft && (
                <GlassButton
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
        <div role="group" aria-label="PV máximos" className="flex items-center gap-2">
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
}: {
    campaign: Campaign
    paused?: boolean
    only?: string
    apply?: (c: import("../../combat/schema").Change) => void
}) {
    const { rows, query, save, submit, pending } = usePreparation<Npc>(campaign, "npcs", paused)
    const blocked = paused || query.isError
    const owner = campaign.me.role === "owner",
        manage = owner && campaign.status === "active"
    const [search, setSearch] = useState(""),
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
    const filtered = rows.filter((n) => (only ? n.id === only : n.source.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
    return (
        <div className="space-y-4 pt-4">
            {!only && (
                <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-white/10 bg-black/20 p-3">
                    <div className="min-w-44 flex-1">
                        <SearchInput value={search} onChange={setSearch} placeholder="Buscar NPCs da campanha..." />
                    </div>
                    {manage && <AddNpcMenu onCreate={() => edit({ draftId: randomId() })} onPick={pick} />}
                </div>
            )}
            {query.isLoading ? (
                <p>Carregando NPCs…</p>
            ) : query.isError ? (
                <p role="alert">
                    Falha ao consultar NPCs. <button onClick={() => void query.refetch()}>Tentar novamente</button>
                </p>
            ) : (
                !filtered.length && <p>Nenhum NPC encontrado.</p>
            )}
            {filtered.map((n) => {
                const hp = (body: object) => submit({ method: "PATCH", suffix: `/${n.id}/hp`, body })
                return (
                    <section className="space-y-2" key={n.id}>
                        <RoomNpcRow
                            campaign
                            npc={n}
                            duplicateIndex={n.instanceNumber}
                            editable={n.access.edit}
                            isExpanded={expanded === n.id}
                            isPending={pending}
                            onToggle={() => expand(expanded === n.id ? undefined : n.id)}
                            onApplyHpDelta={(_, delta) =>
                                apply ? apply({ action: delta < 0 ? "damage" : "heal", amount: Math.abs(delta) }) : hp({ delta })
                            }
                            onCommitTempHp={(_, hpTemp) => (apply ? apply({ action: "set", fields: { hpTemp } }) : hp({ hpTemp }))}
                            onRequestRemove={manage ? unlink : undefined}
                        />
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                            <MemberPortraitAvatar name={n.source.name} imageUrl={n.source.image ?? null} />
                            {manage && (
                                <ImageSourcePicker
                                    campaign={campaign}
                                    to={{
                                        kind: "npcs",
                                        target: n.id,
                                        current: n.source.image,
                                        description: [n.source.name, n.source.type, n.source.size].filter(Boolean).join(", "),
                                        apply: (body) => save({ suffix: `/${n.id}/portrait`, body, revision: n.revision }),
                                    }}
                                />
                            )}
                            {owner
                                ? (campaign.members.find((m) => m.id === n.controllerMemberId)?.name ?? "Mestre")
                                : n.access.move
                                  ? "Pode mover o token"
                                  : "Sem controle de movimento"}
                            {n.access.edit && (
                                <GlassButton variant="ghost" onClick={() => edit(n)}>
                                    Editar NPC
                                </GlassButton>
                            )}
                            {manage && (
                                <GlassButton variant="ghost" onClick={() => delegate(n)}>
                                    Gerenciar controle
                                </GlassButton>
                            )}
                            {expanded === n.id && n.access.edit && (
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
                        </div>
                        {expanded === n.id &&
                            owner &&
                            (manage ? (
                                <Notes
                                    npc={n}
                                    save={(masterNotes, revision) =>
                                        save({ method: "PATCH", suffix: `/${n.id}`, revision, body: { masterNotes } })
                                    }
                                />
                            ) : (
                                <p>{n.masterNotes}</p>
                            ))}
                    </section>
                )
            })}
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

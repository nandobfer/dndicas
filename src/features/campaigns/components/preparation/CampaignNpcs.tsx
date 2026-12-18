"use client"
import { useState, useEffect, useRef } from "react"
import { toast } from "sonner"
import { GlassButton } from "@/components/ui/glass-button"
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
export function CampaignNpcs({ campaign }: { campaign: Campaign }) {
    const { rows, query, save, submit, pending } = usePreparation<Npc>(campaign, "npcs")
    const owner = campaign.me.role === "owner",
        manage = owner && campaign.status === "active"
    const [search, setSearch] = useState(""),
        [expanded, expand] = useState<string>(),
        [picker, pick] = useState<PickerMode>(),
        [draft, prepare] = useState<Draft>()
    const [form, edit] = useState<"new" | Npc>(),
        [control, delegate] = useState<Npc>(),
        [remove, unlink] = useState<Npc>()
    const portrait = useRef<{ file: File; url: string } | null>(null)
    function clear() {
        if (portrait.current) URL.revokeObjectURL(portrait.current.url)
        portrait.current = null
    }
    useEffect(() => clear, [])
    useEffect(() => {
        if (!form && !draft) clear()
    }, [form, draft])
    const current = form && form !== "new" ? rows.find((n) => n.id === form.id) : null
    useEffect(() => {
        if (form && form !== "new" && !current?.access.edit) {
            edit(undefined)
            clear()
        }
    }, [form, current])
    async function saveImage(n: Npc, image?: string) {
        const file = portrait.current
        if (file && image === file.url) {
            const body = new FormData()
            body.set("file", file.file)
            await save({ suffix: `/${n.id}/portrait`, revision: n.revision, body })
        } else if (!image && n.source.image) await save({ suffix: `/${n.id}/portrait`, method: "DELETE", revision: n.revision })
        clear()
    }
    async function link(method: string, value?: number) {
        if (!draft) throw new Error("Escolha uma criatura.")
        const { monster, operation, sourceKind } = draft
        const result = await save({
            body: {
                operation,
                sourceKind,
                method,
                value,
                ...(sourceKind === "custom" ? { statBlock: { ...monster, image: "" } } : { sourceId: monster._id }),
            },
        })
        if (sourceKind === "custom") await saveImage(result, monster.image).catch(() => toast.error("NPC criado. Reenvie o retrato em Editar NPC."))
        return result
    }
    const filtered = rows.filter((n) => n.source.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    return (
        <div className="space-y-4 pt-4">
            <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-white/10 bg-black/20 p-3">
                <div className="min-w-44 flex-1">
                    <SearchInput value={search} onChange={setSearch} placeholder="Buscar NPCs da campanha..." />
                </div>
                {manage && <AddNpcMenu onCreate={() => edit("new")} onPick={pick} />}
            </div>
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
                            onApplyHpDelta={(_, delta) => hp({ delta })}
                            onCommitTempHp={(_, hpTemp) => hp({ hpTemp })}
                            onRequestRemove={manage ? unlink : undefined}
                        />
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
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
                                <label className="flex items-center gap-2">
                                    PV máximos{" "}
                                    <GlassNumberInput
                                        min={1}
                                        value={n.hpMax}
                                        onChange={(hpMax) => {
                                            if (hpMax) hp({ hpMax })
                                        }}
                                    />
                                </label>
                            )}
                        </div>
                        {expanded === n.id &&
                            owner &&
                            (manage ? (
                                <Notes
                                    npc={n}
                                    save={(masterNotes, revision) => save({ method: "PATCH", suffix: `/${n.id}`, revision, body: { masterNotes } })}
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
                        pick(undefined)
                        prepare({ sourceKind, monster, operation: crypto.randomUUID() })
                    }}
                />
            )}
            {form && (form === "new" ? manage : current?.access.edit) && (
                <NpcFormModal
                    isOpen
                    title={form === "new" ? "Criar NPC" : "Editar NPC"}
                    subtitle="NPC exclusivo desta campanha."
                    npc={form === "new" ? null : form.source}
                    isSubmitting={pending}
                    onClose={() => edit(undefined)}
                    upload={async (file) => {
                        clear()
                        const url = URL.createObjectURL(file)
                        portrait.current = { file, url }
                        return url
                    }}
                    onSave={async (data) => {
                        if (form === "new")
                            prepare({ operation: crypto.randomUUID(), sourceKind: "custom", monster: { ...data, _id: "draft" } as Monster })
                        else {
                            const updated = await save({
                                method: "PATCH",
                                suffix: `/${form.id}`,
                                revision: form.revision,
                                body: { statBlock: { ...data, image: "" } },
                            })
                            await saveImage(updated, data.image).catch(() => toast.error("Ficha salva. Abra a edição para reenviar o retrato."))
                        }
                    }}
                />
            )}
            {draft && (
                <InitialHpModal
                    campaign
                    isOpen
                    monster={draft.monster}
                    sourceKind={draft.sourceKind === "monster" ? "monster" : "userNpc"}
                    isPending={pending}
                    onClose={() => {
                        if (!pending) {
                            clear()
                            prepare(undefined)
                        }
                    }}
                    rollRequest={async () => {
                        const n = await link("roll")
                        if (!n.roll) throw new Error("Rolagem indisponível.")
                        return n.roll
                    }}
                    onConfirm={async (_, __, value, method = "manual") => {
                        try {
                            if (method !== "roll") await link(method, value)
                            prepare(undefined)
                        } catch {
                            /* A mutação informa a falha. */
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

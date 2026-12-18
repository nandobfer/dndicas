"use client"

import * as React from "react"
import Fuse from "fuse.js"
import { Loader2, Shield } from "lucide-react"
import { toast } from "sonner"
import { SearchInput } from "@/components/ui/search-input"
import { NpcFormModal } from "@/features/monsters/components/npc-form-modal"
import type { CreateMonsterSchema } from "@/features/monsters/api/validation"
import type { Monster } from "@/features/monsters/types/monsters.types"
import { notifyOwlbearOverlaySync } from "./overlay-sync-events"
import { OwlbearSignInPrompt } from "./owlbear-sign-in-prompt"
import { createOwlbearUserNpc, type OwlbearRoomNpc, type OwlbearRoomNpcSourceKind } from "./room-npcs-api"
import type { OwlbearRuntimeState, OwlbearSessionState } from "./types"
import { useInfiniteOwlbearUserNpcs } from "./use-owlbear-user-npcs"
import { useRoomInitiative } from "./use-room-initiative"
import { useRoomNpcs } from "./use-room-npcs"

type PickerMode = "userNpc" | "monster"

import { AddNpcMenu, InlineStatus, RoomNpcRow, MonsterPickerModal, InitialHpModal, RemoveNpcDialog } from "@/features/monsters/components/instances"
export { getNpcHpBarColor } from "@/features/monsters/components/instances"
export function OwlbearGmNpcsTab({
    runtime,
    session,
    isAuthenticated,
    isAuthLoaded,
    authBridgeUrl,
    authBridgeStatus,
}: {
    runtime: OwlbearRuntimeState
    session: OwlbearSessionState
    isAuthenticated: boolean
    isAuthLoaded: boolean
    authBridgeUrl?: string | null
    authBridgeStatus?: "idle" | "connecting" | "ready" | "received" | "unavailable"
}) {
    const roomId = runtime.roomId
    const { items, isLoading, errorMessage, linkNpc, updateNpc, removeNpc } = useRoomNpcs(
        roomId,
        session.sessionToken,
        runtime.status === "ready" && session.sessionStatus === "ready" && isAuthenticated,
    )
    const { addNpcInitiative } = useRoomInitiative(runtime.status === "ready" && session.sessionStatus === "ready" && isAuthenticated)
    const [search, setSearch] = React.useState("")
    const [expandedId, setExpandedId] = React.useState<string | null>(null)
    const [pickerMode, setPickerMode] = React.useState<PickerMode | null>(null)
    const [isFormOpen, setIsFormOpen] = React.useState(false)
    const [initialHpTarget, setInitialHpTarget] = React.useState<{ sourceKind: OwlbearRoomNpcSourceKind; monster: Monster } | null>(null)
    const [pendingId, setPendingId] = React.useState<string | null>(null)
    const [npcToRemove, setNpcToRemove] = React.useState<OwlbearRoomNpc | null>(null)
    const [isCreatingNpc, setIsCreatingNpc] = React.useState(false)
    const [isLinking, setIsLinking] = React.useState(false)

    const filteredItems = React.useMemo(() => {
        const available = items.filter((item) => item.source)
        if (!search.trim()) return available
        const fuse = new Fuse(available, {
            keys: ["source.name", "source.originalName", "source.source"],
            threshold: 0.35,
            ignoreLocation: true,
        })
        return fuse.search(search).map((result) => result.item)
    }, [items, search])

    const nameCounts = React.useMemo(() => {
        const counts = new Map<string, number>()
        for (const item of items) {
            if (!item.source) continue
            const name = item.source.name.trim().toLowerCase()
            counts.set(name, (counts.get(name) || 0) + 1)
        }
        return counts
    }, [items])

    const orderedItems = React.useMemo(() => {
        return [...items].sort((a, b) => {
            const dateA = new Date(a.createdAt).getTime()
            const dateB = new Date(b.createdAt).getTime()
            return dateA - dateB
        })
    }, [items])

    const duplicateIndices = React.useMemo(() => {
        const indices = new Map<string, number>()
        const counters = new Map<string, number>()
        for (const item of orderedItems) {
            if (!item.source) continue
            const name = item.source.name.trim().toLowerCase()
            const count = nameCounts.get(name) || 0
            if (count > 1) {
                const currentIndex = (counters.get(name) || 0) + 1
                counters.set(name, currentIndex)
                indices.set(item.id, currentIndex)
            }
        }
        return indices
    }, [orderedItems, nameCounts])

    const handleSelectMonster = React.useCallback((monster: Monster, sourceKind: OwlbearRoomNpcSourceKind) => {
        setPickerMode(null)
        setInitialHpTarget({ sourceKind, monster })
    }, [])

    const handleConfirmInitialHp = React.useCallback(
        async (sourceKind: OwlbearRoomNpcSourceKind, monster: Monster, hp: number) => {
            setIsLinking(true)
            try {
                await linkNpc({ sourceKind, sourceId: monster._id, hpCurrent: hp, hpMax: hp, hpTemp: 0 })
                setInitialHpTarget(null)
                toast.success(`${monster.name} adicionado à sala.`)
            } catch (error) {
                toast.error(error instanceof Error ? error.message : "Não foi possível adicionar NPC à sala.")
            } finally {
                setIsLinking(false)
            }
        },
        [linkNpc],
    )

    const handleCreateNpc = React.useCallback(
        async (data: CreateMonsterSchema) => {
            if (!roomId || !session.sessionToken) return

            setIsCreatingNpc(true)
            try {
                const npc = await createOwlbearUserNpc(roomId, session.sessionToken, data)
                setIsFormOpen(false)
                handleSelectMonster(npc, "userNpc")
            } finally {
                setIsCreatingNpc(false)
            }
        },
        [handleSelectMonster, roomId, session.sessionToken],
    )

    const handleApplyHpDelta = React.useCallback(
        (npc: OwlbearRoomNpc, delta: number) => {
            const nextHp = Math.max(0, Math.min(npc.hpMax, npc.hpCurrent + delta))
            setPendingId(npc.id)
            notifyOwlbearOverlaySync({
                kind: "npc",
                refId: npc.id,
                hpCurrent: nextHp,
                hpMax: npc.hpMax,
                hpTemp: npc.hpTemp ?? 0,
                name: npc.source?.name ?? "NPC",
            })
            void updateNpc(npc.id, { hpCurrent: nextHp })
                .then((updated) => {
                    notifyOwlbearOverlaySync({
                        kind: "npc",
                        refId: updated.id,
                        hpCurrent: updated.hpCurrent,
                        hpMax: updated.hpMax,
                        hpTemp: updated.hpTemp ?? 0,
                        name: updated.source?.name ?? npc.source?.name ?? "NPC",
                    })
                })
                .catch((error) => {
                    toast.error(error instanceof Error ? error.message : "Não foi possível atualizar PV.")
                })
                .finally(() => setPendingId(null))
        },
        [updateNpc],
    )

    const handleCommitTempHp = React.useCallback(
        (npc: OwlbearRoomNpc, hpTemp: number) => {
            const nextHpTemp = Math.max(0, hpTemp)
            setPendingId(npc.id)
            notifyOwlbearOverlaySync({
                kind: "npc",
                refId: npc.id,
                hpCurrent: npc.hpCurrent,
                hpMax: npc.hpMax,
                hpTemp: nextHpTemp,
                name: npc.source?.name ?? "NPC",
            })
            void updateNpc(npc.id, { hpTemp: nextHpTemp })
                .then((updated) => {
                    notifyOwlbearOverlaySync({
                        kind: "npc",
                        refId: updated.id,
                        hpCurrent: updated.hpCurrent,
                        hpMax: updated.hpMax,
                        hpTemp: updated.hpTemp ?? 0,
                        name: updated.source?.name ?? npc.source?.name ?? "NPC",
                    })
                })
                .catch((error) => {
                    toast.error(error instanceof Error ? error.message : "Não foi possível atualizar PV temporário.")
                })
                .finally(() => setPendingId(null))
        },
        [updateNpc],
    )

    const handleAddToInitiative = React.useCallback(
        (npc: OwlbearRoomNpc) => {
            const dexterity = npc.source?.attributes?.dexterity ?? 10
            const dexModifier = Math.floor((dexterity - 10) / 2)
            const roll = Math.floor(Math.random() * 20) + 1
            const initiative = roll + dexModifier

            void addNpcInitiative({
                npcId: npc.id,
                initiative,
                roll,
                dexModifier,
            })
                .then(() => {
                    toast.success(`${npc.source?.name ?? "NPC"} entrou na iniciativa com ${initiative}.`)
                })
                .catch((error) => {
                    toast.error(error instanceof Error ? error.message : "Não foi possível adicionar NPC à iniciativa.")
                })
        },
        [addNpcInitiative],
    )

    const handleRemove = React.useCallback(() => {
        if (!npcToRemove) return
        const npcId = npcToRemove.id
        setPendingId(npcId)
        void removeNpc(npcId)
            .then(() => {
                setNpcToRemove(null)
                setExpandedId((current) => (current === npcId ? null : current))
            })
            .catch((error) => {
                toast.error(error instanceof Error ? error.message : "Não foi possível remover NPC da sala.")
            })
            .finally(() => setPendingId(null))
    }, [npcToRemove, removeNpc])

    if (!isAuthLoaded) {
        return (
            <div className="flex h-full min-h-0 items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
            </div>
        )
    }

    if (!isAuthenticated) {
        return (
            <OwlbearSignInPrompt
                title="Login necessário"
                description="Para gerenciar NPCs da sala, faça login no Dungeons & Dicas em uma aba do navegador e reabra esta action."
                loginUrl={authBridgeUrl}
                bridgeStatus={authBridgeStatus}
            />
        )
    }

    if (runtime.status !== "ready" || session.sessionStatus === "idle" || session.sessionStatus === "loading" || isLoading) {
        return (
            <div className="flex h-full min-h-0 items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
            </div>
        )
    }

    if (session.sessionStatus === "error" || !session.sessionToken || !roomId) {
        return <InlineStatus tone="error" message="A sessão Owlbear-aware não pôde ser inicializada. Reabra a action para tentar novamente." />
    }

    return (
        <div className="h-full min-h-0 overflow-auto pr-1">
            <div className="space-y-4">
                <div className="flex flex-col gap-3 rounded-3xl border border-white/10 bg-black/20 p-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                        <SearchInput value={search} onChange={setSearch} placeholder="Buscar NPCs da sala..." />
                    </div>
                    <AddNpcMenu onCreate={() => setIsFormOpen(true)} onPick={setPickerMode} />
                </div>

                {errorMessage && <InlineStatus tone="error" message={errorMessage} />}

                {filteredItems.length === 0 ? (
                    <div className="flex min-h-[420px] items-center justify-center rounded-2xl border border-dashed border-white/10 bg-black/20 p-8">
                        <div className="max-w-xl text-center">
                            <Shield className="mx-auto h-10 w-10 text-white/35" />
                            <h2 className="mt-4 text-xl font-semibold text-white">Nenhum NPC vinculado</h2>
                            <p className="mt-3 text-sm leading-6 text-white/60">
                                Adicione NPCs ou monstros à sala para controlar PV e consultar a ficha durante a sessão.
                            </p>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-2" data-testid="gm-room-npcs-table">
                        {filteredItems.map((npc) => (
                            <RoomNpcRow
                                key={npc.id}
                                npc={npc}
                                duplicateIndex={duplicateIndices.get(npc.id)}
                                isExpanded={expandedId === npc.id}
                                isPending={pendingId === npc.id}
                                onToggle={() => setExpandedId((current) => (current === npc.id ? null : npc.id))}
                                onApplyHpDelta={handleApplyHpDelta}
                                onCommitTempHp={handleCommitTempHp}
                                onAddToInitiative={handleAddToInitiative}
                                onRequestRemove={setNpcToRemove}
                            />
                        ))}
                    </div>
                )}
            </div>

            <NpcFormModal
                npc={null}
                isOpen={isFormOpen}
                onClose={() => {
                    if (!isCreatingNpc) setIsFormOpen(false)
                }}
                onSave={handleCreateNpc}
                isSubmitting={isCreatingNpc}
                title="Criar NPC"
                subtitle="Crie um NPC na sua conta e adicione-o à sala do Owlbear."
                entityLabel="NPC"
                sourceDefault="Homebrew"
            />

            <MonsterPickerModal
                mode={pickerMode}
                useNpcs={function useNpcs(filters, options) {
                    return useInfiniteOwlbearUserNpcs(roomId, session.sessionToken, filters, options)
                }}
                isOpen={pickerMode !== null}
                onClose={() => setPickerMode(null)}
                onSelect={handleSelectMonster}
            />

            <InitialHpModal
                monster={initialHpTarget?.monster ?? null}
                sourceKind={initialHpTarget?.sourceKind ?? "userNpc"}
                isOpen={initialHpTarget !== null}
                isPending={isLinking}
                onClose={() => {
                    if (!isLinking) setInitialHpTarget(null)
                }}
                onConfirm={handleConfirmInitialHp}
            />

            <RemoveNpcDialog
                npc={npcToRemove}
                isPending={pendingId === npcToRemove?.id}
                onClose={() => {
                    if (!pendingId) setNpcToRemove(null)
                }}
                onConfirm={handleRemove}
            />
        </div>
    )
}

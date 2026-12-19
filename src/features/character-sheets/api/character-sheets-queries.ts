"use client"

import type { InfiniteData } from "@tanstack/react-query"
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import * as personal from "./character-sheets-api"
import { useSheetConfig } from "./character-sheet-client-config"
import type {
    CharacterSheet,
    CharacterSheetFull,
    CharacterAttack,
    CharacterItem,
    CharacterSpell,
    PatchSheetBody,
    CreateItemBody,
    PatchItemBody,
    CreateSpellBody,
    PatchSpellBody,
    CreateTraitBody,
    CreateFeatBody,
    CreateAttackBody,
    PatchAttackBody,
    CreateAssistedSheetBody,
    SheetsListResponse,
} from "../types/character-sheet.types"

const buildOptimisticId = (prefix: string) => `optimistic-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

interface OptimisticEntityOptions {
    onOptimisticCreate?: (optimisticId: string) => void
    onCreateSuccess?: (payload: { optimisticId: string; createdId: string }) => void
}

const mergeCachedSheet = (current: CharacterSheetFull | CharacterSheet | undefined, updated: CharacterSheet): CharacterSheetFull | CharacterSheet =>
    current ? { ...current, ...updated } : updated

const removeDeletedSheetFromInfiniteCache = (
    current: InfiniteData<SheetsListResponse> | undefined,
    deletedSheetId: string,
): InfiniteData<SheetsListResponse> | undefined => {
    if (!current) return current

    return {
        ...current,
        pages: current.pages.map((page) => ({
            ...page,
            sheets: page.sheets.filter((sheet) => sheet._id !== deletedSheetId),
            total: Math.max(page.total - Number(page.sheets.some((sheet) => sheet._id === deletedSheetId)), 0),
        })),
    }
}

export function sheetKeysFor(prefix: readonly string[] = []) {
    const sheetsKeys = {
        all: [...prefix, "character-sheets"] as const,
        lists: () => [...sheetsKeys.all, "list"] as const,
        list: (params: { search?: string; limit?: number }) => [...sheetsKeys.lists(), params] as const,
        infinite: (params: { search?: string; limit?: number }) => [...sheetsKeys.all, "infinite", params] as const,
        details: () => [...sheetsKeys.all, "detail"] as const,
        detail: (id: string) => [...sheetsKeys.details(), id] as const,
        bySlug: (slug: string) => [...sheetsKeys.details(), "slug", slug] as const,
        items: (sheetId: string) => [...sheetsKeys.all, "items", sheetId] as const,
        spells: (sheetId: string) => [...sheetsKeys.all, "spells", sheetId] as const,
        traits: (sheetId: string) => [...sheetsKeys.all, "traits", sheetId] as const,
        feats: (sheetId: string) => [...sheetsKeys.all, "feats", sheetId] as const,
        attacks: (sheetId: string) => [...sheetsKeys.all, "attacks", sheetId] as const,
    }

    const levelUpKeys = {
        options: (sheetId: string, subclassId: string | null) => [...sheetsKeys.all, "level-up", sheetId, "options", subclassId ?? ""] as const,
        status: (sheetId: string) => [...sheetsKeys.all, "level-up", sheetId, "status"] as const,
        all: (sheetId: string) => [...sheetsKeys.all, "level-up", sheetId] as const,
    }

    return { sheetsKeys, levelUpKeys }
}
export const { sheetsKeys, levelUpKeys } = sheetKeysFor()
function useSheetApi() {
    const config = useSheetConfig()
    return {
        api: config.scope || config.getHeaders || config.apiBase !== "/api/character-sheets" ? personal.sheetApi(config) : personal,
        ...sheetKeysFor(config.scope),
    }
}
// ─── List ─────────────────────────────────────────────────────────────────────

export function useInfiniteSheets(search?: string, limit = 12) {
    const { api, sheetsKeys } = useSheetApi()
    return useInfiniteQuery({
        queryKey: sheetsKeys.infinite({ search, limit }),
        queryFn: ({ pageParam = 1 }) => api.fetchSheets({ page: pageParam as number, limit, search }),
        initialPageParam: 1,
        getNextPageParam: (lastPage) => (lastPage.hasNextPage ? lastPage.page + 1 : undefined),
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

// ─── Detail ───────────────────────────────────────────────────────────────────

export function useSheet(id: string | null) {
    const { api, sheetsKeys } = useSheetApi()
    return useQuery({
        queryKey: sheetsKeys.detail(id ?? ""),
        queryFn: () => api.fetchSheet(id!),
        enabled: !!id,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useSheetBySlug(slug: string | null) {
    const { api, sheetsKeys } = useSheetApi()
    return useQuery({
        queryKey: sheetsKeys.bySlug(slug ?? ""),
        queryFn: () => api.fetchSheetBySlug(slug!),
        enabled: !!slug,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function useCreateSheet() {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (name?: string) => api.createSheet(name),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.lists() }),
    })
}

export function useCreateAssistedSheet() {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateAssistedSheetBody) => api.createAssistedSheet(data),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.lists() }),
    })
}

export function usePatchSheet(id: string, currentSlug?: string, confirm?: (sheet: CharacterSheet, sent: PatchSheetBody) => void) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: PatchSheetBody) => api.patchSheet(id, data),
        onSuccess: (updated, sent) => {
            const cachedDetail = qc.getQueryData<CharacterSheetFull | CharacterSheet>(sheetsKeys.detail(id))
            const cachedByCurrentSlug = currentSlug ? qc.getQueryData<CharacterSheetFull | CharacterSheet>(sheetsKeys.bySlug(currentSlug)) : undefined
            const mergedSheet = mergeCachedSheet(cachedByCurrentSlug ?? cachedDetail, updated)
            confirm?.(mergedSheet, sent)

            qc.setQueryData(sheetsKeys.detail(id), mergeCachedSheet(cachedDetail ?? cachedByCurrentSlug, updated))
            if (currentSlug) {
                qc.setQueryData(sheetsKeys.bySlug(currentSlug), mergedSheet)
            }
            qc.setQueryData(sheetsKeys.bySlug(updated.slug), mergedSheet)
            qc.invalidateQueries({ queryKey: sheetsKeys.details() })
        },
    })
}

export function useDeleteSheet() {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (id: string) => api.deleteSheet(id),
        onSuccess: async (_data, deletedSheetId) => {
            qc.setQueriesData<InfiniteData<SheetsListResponse>>({ queryKey: [...sheetsKeys.all, "infinite"] }, (current) =>
                removeDeletedSheetFromInfiniteCache(current, deletedSheetId),
            )
            qc.removeQueries({ queryKey: sheetsKeys.detail(deletedSheetId) })
            await Promise.all([
                qc.invalidateQueries({ queryKey: [...sheetsKeys.all, "infinite"] }),
                qc.invalidateQueries({ queryKey: sheetsKeys.lists() }),
                qc.invalidateQueries({ queryKey: sheetsKeys.details() }),
            ])
        },
    })
}

// ─── Items ────────────────────────────────────────────────────────────────────

export function useItems(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useQuery({
        queryKey: sheetsKeys.items(sheetId),
        queryFn: async () => {
            const fetchedItems = await api.fetchItems(sheetId)
            const currentItems = qc.getQueryData<CharacterItem[]>(sheetsKeys.items(sheetId)) ?? []
            const clientKeyById = new Map(
                currentItems.map((item) => [item._id, item.clientKey]).filter((entry): entry is [string, string] => !!entry[1]),
            )
            return fetchedItems.map((item) => ({
                ...item,
                clientKey: clientKeyById.get(item._id) ?? item.clientKey,
            }))
        },
        enabled: !!sheetId,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useAddItem(sheetId: string, options?: OptimisticEntityOptions) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateItemBody) => api.addItem(sheetId, data),
        onMutate: async (data) => {
            await qc.cancelQueries({ queryKey: sheetsKeys.items(sheetId) })
            const previousItems = qc.getQueryData<CharacterItem[]>(sheetsKeys.items(sheetId)) ?? []
            const optimisticId = buildOptimisticId("item")
            const optimisticItem: CharacterItem = {
                _id: optimisticId,
                clientKey: optimisticId,
                sheetId,
                catalogItemId: data.catalogItemId ?? null,
                name: data.name,
                image: data.image ?? null,
                quantity: data.quantity ?? 1,
                notes: data.notes ?? "",
                equipped: false,
                catalogItemType: null,
                catalogAc: null,
                catalogAcType: null,
                catalogArmorType: null,
                catalogAcBonus: null,
                createdAt: new Date().toISOString(),
            }

            qc.setQueryData<CharacterItem[]>(sheetsKeys.items(sheetId), [...previousItems, optimisticItem])
            options?.onOptimisticCreate?.(optimisticId)
            return { previousItems, optimisticId }
        },
        onError: (_error, _data, context) => {
            if (context?.previousItems) qc.setQueryData(sheetsKeys.items(sheetId), context.previousItems)
        },
        onSuccess: (created, _data, context) => {
            qc.setQueryData<CharacterItem[]>(sheetsKeys.items(sheetId), (current = []) =>
                current.map((item) => (item._id === context?.optimisticId ? { ...created, clientKey: context.optimisticId } : item)),
            )
            if (context?.optimisticId) options?.onCreateSuccess?.({ optimisticId: context.optimisticId, createdId: created._id })
        },
        onSettled: () => qc.invalidateQueries({ queryKey: sheetsKeys.items(sheetId) }),
    })
}

export function usePatchItem(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: ({ itemId, data }: { itemId: string; data: PatchItemBody }) => api.patchItem(sheetId, itemId, data),
        onMutate: async ({ itemId, data }) => {
            await qc.cancelQueries({ queryKey: sheetsKeys.items(sheetId) })
            const previousItems = qc.getQueryData<CharacterItem[]>(sheetsKeys.items(sheetId)) ?? []
            qc.setQueryData<CharacterItem[]>(sheetsKeys.items(sheetId), (current = []) =>
                current.map((item) => (item._id === itemId ? { ...item, ...data } : item)),
            )
            return { previousItems }
        },
        onError: (_error, _vars, context) => {
            if (context?.previousItems) qc.setQueryData(sheetsKeys.items(sheetId), context.previousItems)
        },
        onSuccess: (updated, variables) => {
            if (updated) {
                qc.setQueryData<CharacterItem[]>(sheetsKeys.items(sheetId), (current = []) =>
                    current.map((item) => (item._id === variables.itemId ? { ...updated, _id: variables.itemId } : item)),
                )
            }
        },
        onSettled: () => qc.invalidateQueries({ queryKey: sheetsKeys.items(sheetId) }),
    })
}

export function useRemoveItem(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (itemId: string) => api.removeItem(sheetId, itemId),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.items(sheetId) }),
    })
}

// ─── Spells ───────────────────────────────────────────────────────────────────

export function useSheetSpells(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useQuery({
        queryKey: sheetsKeys.spells(sheetId),
        queryFn: async () => {
            const fetchedSpells = await api.fetchSpells(sheetId)
            const currentSpells = qc.getQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId)) ?? []
            const clientKeyById = new Map(
                currentSpells.map((spell) => [spell._id, spell.clientKey]).filter((entry): entry is [string, string] => !!entry[1]),
            )
            return fetchedSpells.map((spell) => ({
                ...spell,
                clientKey: clientKeyById.get(spell._id) ?? spell.clientKey,
            }))
        },
        enabled: !!sheetId,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useAddSpell(sheetId: string, options?: OptimisticEntityOptions) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateSpellBody) => api.addSpell(sheetId, data),
        onMutate: async (data) => {
            await qc.cancelQueries({ queryKey: sheetsKeys.spells(sheetId) })
            const previousSpells = qc.getQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId)) ?? []
            const optimisticId = buildOptimisticId("spell")
            const optimisticSpell: CharacterSpell = {
                _id: optimisticId,
                clientKey: optimisticId,
                sheetId,
                catalogSpellId: data.catalogSpellId ?? null,
                name: data.name,
                circle: data.circle ?? null,
                school: data.school ?? "",
                image: data.image ?? null,
                prepared: data.prepared ?? false,
                components: data.components ?? [],
                castingTime: data.castingTime ?? "",
                range: data.range ?? "",
                concentration: data.concentration ?? false,
                ritual: data.ritual ?? false,
                material: data.material ?? false,
                notes: data.notes ?? "",
                createdAt: new Date().toISOString(),
            }

            qc.setQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId), [...previousSpells, optimisticSpell])
            options?.onOptimisticCreate?.(optimisticId)
            return { previousSpells, optimisticId }
        },
        onError: (_error, _data, context) => {
            if (context?.previousSpells) qc.setQueryData(sheetsKeys.spells(sheetId), context.previousSpells)
        },
        onSuccess: (created, _data, context) => {
            qc.setQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId), (current = []) =>
                current.map((spell) => (spell._id === context?.optimisticId ? { ...created, clientKey: context.optimisticId } : spell)),
            )
            if (context?.optimisticId) options?.onCreateSuccess?.({ optimisticId: context.optimisticId, createdId: created._id })
        },
        onSettled: () => qc.invalidateQueries({ queryKey: sheetsKeys.spells(sheetId) }),
    })
}

export function usePatchSpell(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: ({ spellId, data }: { spellId: string; data: PatchSpellBody }) => api.patchSpell(sheetId, spellId, data),
        onMutate: async ({ spellId, data }) => {
            await qc.cancelQueries({ queryKey: sheetsKeys.spells(sheetId) })
            const previousSpells = qc.getQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId)) ?? []
            qc.setQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId), (current = []) =>
                current.map((spell) => (spell._id === spellId ? { ...spell, ...data } : spell)),
            )
            return { previousSpells }
        },
        onError: (_error, _vars, context) => {
            if (context?.previousSpells) qc.setQueryData(sheetsKeys.spells(sheetId), context.previousSpells)
        },
        onSuccess: (updated, variables) => {
            if (updated) {
                qc.setQueryData<CharacterSpell[]>(sheetsKeys.spells(sheetId), (current = []) =>
                    current.map((spell) => (spell._id === variables.spellId ? { ...updated, _id: variables.spellId } : spell)),
                )
            }
        },
        onSettled: () => qc.invalidateQueries({ queryKey: sheetsKeys.spells(sheetId) }),
    })
}

export function useRemoveSpell(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (spellId: string) => api.removeSpell(sheetId, spellId),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.spells(sheetId) }),
    })
}

// ─── Traits ───────────────────────────────────────────────────────────────────

export function useTraits(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    return useQuery({
        queryKey: sheetsKeys.traits(sheetId),
        queryFn: () => api.fetchTraits(sheetId),
        enabled: !!sheetId,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useAddTrait(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateTraitBody) => api.addTrait(sheetId, data),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.traits(sheetId) }),
    })
}

export function useRemoveTrait(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (traitId: string) => api.removeTrait(sheetId, traitId),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.traits(sheetId) }),
    })
}

// ─── Feats ────────────────────────────────────────────────────────────────────

export function useSheetFeats(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    return useQuery({
        queryKey: sheetsKeys.feats(sheetId),
        queryFn: () => api.fetchFeats(sheetId),
        enabled: !!sheetId,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useAddFeat(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateFeatBody) => api.addFeat(sheetId, data),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.feats(sheetId) }),
    })
}

export function useRemoveFeat(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (featId: string) => api.removeFeat(sheetId, featId),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.feats(sheetId) }),
    })
}

// ─── Attacks ──────────────────────────────────────────────────────────────────

export function useAttacks(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useQuery({
        queryKey: sheetsKeys.attacks(sheetId),
        queryFn: async () => {
            const fetchedAttacks = await api.fetchAttacks(sheetId)
            const currentAttacks = qc.getQueryData<CharacterAttack[]>(sheetsKeys.attacks(sheetId)) ?? []
            const clientKeyById = new Map(
                currentAttacks.map((attack) => [attack._id, attack.clientKey]).filter((entry): entry is [string, string] => !!entry[1]),
            )
            return fetchedAttacks.map((attack) => ({
                ...attack,
                clientKey: clientKeyById.get(attack._id) ?? attack.clientKey,
            }))
        },
        enabled: !!sheetId,
        staleTime: 0,
        refetchOnWindowFocus: false,
    })
}

export function useAddAttack(sheetId: string, options?: OptimisticEntityOptions) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (data: CreateAttackBody) => api.addAttack(sheetId, data),
        onMutate: async (data) => {
            await qc.cancelQueries({ queryKey: sheetsKeys.attacks(sheetId) })
            const previousAttacks = qc.getQueryData<CharacterAttack[]>(sheetsKeys.attacks(sheetId)) ?? []
            const optimisticId = buildOptimisticId("attack")
            const optimisticAttack: CharacterAttack = {
                _id: optimisticId,
                clientKey: optimisticId,
                sheetId,
                name: data.name,
                attackBonus: data.attackBonus ?? "",
                damageType: data.damageType ?? "",
                notes: data.notes ?? "",
                createdAt: new Date().toISOString(),
            }

            qc.setQueryData<CharacterAttack[]>(sheetsKeys.attacks(sheetId), [...previousAttacks, optimisticAttack])
            options?.onOptimisticCreate?.(optimisticId)
            return { previousAttacks, optimisticId }
        },
        onError: (_error, _data, context) => {
            if (context?.previousAttacks) qc.setQueryData(sheetsKeys.attacks(sheetId), context.previousAttacks)
        },
        onSuccess: (created, _data, context) => {
            qc.setQueryData<CharacterAttack[]>(sheetsKeys.attacks(sheetId), (current = []) =>
                current.map((attack) => (attack._id === context?.optimisticId ? { ...created, clientKey: context.optimisticId } : attack)),
            )
            if (context?.optimisticId) options?.onCreateSuccess?.({ optimisticId: context.optimisticId, createdId: created._id })
        },
        onSettled: () => qc.invalidateQueries({ queryKey: sheetsKeys.attacks(sheetId) }),
    })
}

export function usePatchAttack(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: ({ attackId, data }: { attackId: string; data: PatchAttackBody }) => api.patchAttack(sheetId, attackId, data),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.attacks(sheetId) }),
    })
}

export function useRemoveAttack(sheetId: string) {
    const { api, sheetsKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (attackId: string) => api.removeAttack(sheetId, attackId),
        onSuccess: () => qc.invalidateQueries({ queryKey: sheetsKeys.attacks(sheetId) }),
    })
}

// ─── Subida de nível (DND-56) ─────────────────────────────────────────────────

/** Opções do próximo nível (e a subida pendente da campanha, quando a ficha é de uma). */
export function useSheetLevelUp(sheetId: string | null, subclassId: string | null = null, enabled = true) {
    const { api, levelUpKeys } = useSheetApi()
    return useQuery({
        queryKey: levelUpKeys.options(sheetId ?? "", subclassId),
        queryFn: () => api.fetchSheetLevelUp(sheetId!, subclassId),
        enabled: Boolean(sheetId) && enabled,
        staleTime: 0,
        refetchOnWindowFocus: true,
    })
}

/** Só a situação da subida (ficha de campanha, degrau pendente, modo): leve, para o botão, o aviso e o campo XP. */
export function useSheetLevelUpStatus(sheetId: string | null, enabled = true) {
    const { api, levelUpKeys } = useSheetApi()
    return useQuery({
        queryKey: levelUpKeys.status(sheetId ?? ""),
        queryFn: () => api.fetchSheetLevelUp(sheetId!, null, true),
        enabled: Boolean(sheetId) && enabled,
        staleTime: 0,
        refetchOnWindowFocus: true,
        refetchInterval: 60_000,
    })
}

export function useApplySheetLevelUp(sheetId: string) {
    const { api, sheetsKeys, levelUpKeys } = useSheetApi()
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (choices: import("../level-up/level-up-types").LevelUpChoices) => api.postSheetLevelUp(sheetId, choices),
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: levelUpKeys.all(sheetId) })
            void qc.invalidateQueries({ queryKey: sheetsKeys.details() })
            void qc.invalidateQueries({ queryKey: sheetsKeys.spells(sheetId) })
            void qc.invalidateQueries({ queryKey: sheetsKeys.attacks(sheetId) })
        },
    })
}

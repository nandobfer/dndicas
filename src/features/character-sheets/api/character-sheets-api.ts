"use client"

import { buildPusherOriginHeader } from "@/core/realtime/pusher-origin"
import type { CharacterSheetClientConfig } from "./character-sheet-client-config"
import type {
    CharacterSheet,
    CharacterSheetFull,
    CharacterItem,
    CharacterSpell,
    CharacterTrait,
    CharacterFeat,
    CharacterAttack,
    SheetsListResponse,
    PatchSheetBody,
    CreateAssistedSheetBody,
    CreateItemBody,
    PatchItemBody,
    CreateSpellBody,
    PatchSpellBody,
    CreateTraitBody,
    CreateFeatBody,
    CreateAttackBody,
    PatchAttackBody,
} from "../types/character-sheet.types"

export function sheetApi(config: CharacterSheetClientConfig) {
    const fetch: typeof globalThis.fetch = config.transport ?? ((...args) => globalThis.fetch(...args))
    const buildJsonRequestInit = (method: "POST" | "PATCH" | "DELETE", body?: unknown): RequestInit => ({
        method,
        headers: {
            "Content-Type": "application/json",
            ...buildPusherOriginHeader(),
            ...config.getHeaders?.(),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

    const handleResponse = async <T>(res: Response): Promise<T> => {
        if (!res.ok) {
            const error = await res.json().catch(() => ({ error: "Erro desconhecido" }))
            throw new Error(error.error ?? `HTTP ${res.status}`)
        }
        return res.json() as Promise<T>
    }

    // ─── Character Sheets ─────────────────────────────────────────────────────────

    const fetchSheets = (params: { page?: number; limit?: number; search?: string } = {}): Promise<SheetsListResponse> => {
        const { apiBase, getHeaders } = config
        const q = new URLSearchParams()
        if (params.page) q.set("page", String(params.page))
        if (params.limit) q.set("limit", String(params.limit))
        if (params.search) q.set("search", params.search)
        return fetch(`${apiBase}?${q.toString()}`, {
            headers: {
                ...getHeaders?.(),
            },
        }).then(handleResponse<SheetsListResponse>)
    }

    const fetchSheet = (id: string): Promise<CharacterSheetFull> =>
        fetch(`${config.apiBase}/${id}`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterSheetFull>)

    const fetchSheetBySlug = (slug: string): Promise<CharacterSheetFull> =>
        fetch(`${config.apiBase}/by-slug?slug=${encodeURIComponent(slug)}`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterSheetFull>)

    const createSheet = (name?: string): Promise<CharacterSheet> =>
        fetch(config.apiBase, buildJsonRequestInit("POST", name ? { name } : {})).then(handleResponse<CharacterSheet>)

    const createAssistedSheet = (data: CreateAssistedSheetBody): Promise<CharacterSheet> =>
        fetch(`${config.apiBase}/assisted`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterSheet>)

    const patchSheet = (id: string, data: PatchSheetBody): Promise<CharacterSheet> =>
        fetch(`${config.apiBase}/${id}`, buildJsonRequestInit("PATCH", data)).then(handleResponse<CharacterSheet>)

    const deleteSheet = (id: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${id}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Items ────────────────────────────────────────────────────────────────────

    const fetchItems = (sheetId: string): Promise<CharacterItem[]> =>
        fetch(`${config.apiBase}/${sheetId}/items`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterItem[]>)

    const addItem = (sheetId: string, data: CreateItemBody): Promise<CharacterItem> =>
        fetch(`${config.apiBase}/${sheetId}/items`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterItem>)

    const patchItem = (sheetId: string, itemId: string, data: PatchItemBody): Promise<CharacterItem> =>
        fetch(`${config.apiBase}/${sheetId}/items/${itemId}`, buildJsonRequestInit("PATCH", data)).then(handleResponse<CharacterItem>)

    const removeItem = (sheetId: string, itemId: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${sheetId}/items/${itemId}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Spells ───────────────────────────────────────────────────────────────────

    const fetchSpells = (sheetId: string): Promise<CharacterSpell[]> =>
        fetch(`${config.apiBase}/${sheetId}/spells`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterSpell[]>)

    const addSpell = (sheetId: string, data: CreateSpellBody): Promise<CharacterSpell> =>
        fetch(`${config.apiBase}/${sheetId}/spells`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterSpell>)

    const patchSpell = (sheetId: string, spellId: string, data: PatchSpellBody): Promise<CharacterSpell> =>
        fetch(`${config.apiBase}/${sheetId}/spells/${spellId}`, buildJsonRequestInit("PATCH", data)).then(handleResponse<CharacterSpell>)

    const removeSpell = (sheetId: string, spellId: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${sheetId}/spells/${spellId}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Traits ───────────────────────────────────────────────────────────────────

    const fetchTraits = (sheetId: string): Promise<CharacterTrait[]> =>
        fetch(`${config.apiBase}/${sheetId}/traits`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterTrait[]>)

    const addTrait = (sheetId: string, data: CreateTraitBody): Promise<CharacterTrait> =>
        fetch(`${config.apiBase}/${sheetId}/traits`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterTrait>)

    const removeTrait = (sheetId: string, traitId: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${sheetId}/traits/${traitId}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Feats ────────────────────────────────────────────────────────────────────

    const fetchFeats = (sheetId: string): Promise<CharacterFeat[]> =>
        fetch(`${config.apiBase}/${sheetId}/feats`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterFeat[]>)

    const addFeat = (sheetId: string, data: CreateFeatBody): Promise<CharacterFeat> =>
        fetch(`${config.apiBase}/${sheetId}/feats`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterFeat>)

    const removeFeat = (sheetId: string, featId: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${sheetId}/feats/${featId}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Attacks ──────────────────────────────────────────────────────────────────

    const fetchAttacks = (sheetId: string): Promise<CharacterAttack[]> =>
        fetch(`${config.apiBase}/${sheetId}/attacks`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<CharacterAttack[]>)

    const addAttack = (sheetId: string, data: CreateAttackBody): Promise<CharacterAttack> =>
        fetch(`${config.apiBase}/${sheetId}/attacks`, buildJsonRequestInit("POST", data)).then(handleResponse<CharacterAttack>)

    const patchAttack = (sheetId: string, attackId: string, data: PatchAttackBody): Promise<CharacterAttack> =>
        fetch(`${config.apiBase}/${sheetId}/attacks/${attackId}`, buildJsonRequestInit("PATCH", data)).then(handleResponse<CharacterAttack>)

    const removeAttack = (sheetId: string, attackId: string): Promise<{ success: boolean }> =>
        fetch(`${config.apiBase}/${sheetId}/attacks/${attackId}`, buildJsonRequestInit("DELETE")).then(handleResponse<{ success: boolean }>)

    // ─── Subida de nível (DND-56) ─────────────────────────────────────────────────

    const fetchSheetLevelUp = (
        id: string,
        subclassId?: string | null,
        statusOnly = false,
    ): Promise<import("../level-up/level-up-types").SheetLevelUpState> => {
        const query = new URLSearchParams()
        if (subclassId) query.set("subclasse", subclassId)
        if (statusOnly) query.set("situacao", "1")
        const suffix = query.toString() ? `?${query.toString()}` : ""
        return fetch(`${config.apiBase}/${id}/level-up${suffix}`, {
            headers: {
                ...config.getHeaders?.(),
            },
        }).then(handleResponse<import("../level-up/level-up-types").SheetLevelUpState>)
    }

    const postSheetLevelUp = (
        id: string,
        choices: import("../level-up/level-up-types").LevelUpChoices,
    ): Promise<{ gains: import("../level-up/level-up-types").LevelUpGains }> =>
        fetch(`${config.apiBase}/${id}/level-up`, buildJsonRequestInit("POST", choices)).then(
            handleResponse<{ gains: import("../level-up/level-up-types").LevelUpGains }>,
        )

    return {
        fetchSheets,
        fetchSheet,
        fetchSheetBySlug,
        createSheet,
        createAssistedSheet,
        patchSheet,
        deleteSheet,
        fetchItems,
        addItem,
        patchItem,
        removeItem,
        fetchSpells,
        addSpell,
        patchSpell,
        removeSpell,
        fetchTraits,
        addTrait,
        removeTrait,
        fetchFeats,
        addFeat,
        removeFeat,
        fetchAttacks,
        addAttack,
        patchAttack,
        removeAttack,
        fetchSheetLevelUp,
        postSheetLevelUp,
    }
}
export const {
    fetchSheets,
    fetchSheet,
    fetchSheetBySlug,
    createSheet,
    createAssistedSheet,
    patchSheet,
    deleteSheet,
    fetchItems,
    addItem,
    patchItem,
    removeItem,
    fetchSpells,
    addSpell,
    patchSpell,
    removeSpell,
    fetchTraits,
    addTrait,
    removeTrait,
    fetchFeats,
    addFeat,
    removeFeat,
    fetchAttacks,
    addAttack,
    patchAttack,
    removeAttack,
    fetchSheetLevelUp,
    postSheetLevelUp,
} = sheetApi({ apiBase: "/api/character-sheets" })

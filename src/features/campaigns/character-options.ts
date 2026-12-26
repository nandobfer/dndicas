import { z } from "zod"

/** O que os jogadores podem fazer com personagens (DND-168). O mestre sempre pode criar e vincular. */
export const CHARACTER_OPTIONS = ["create", "link", "pregens", "swap"] as const
export type CharacterOption = (typeof CHARACTER_OPTIONS)[number]
export type CharacterOptions = Record<CharacterOption, boolean>

export const characterOptionsSchema = z
    .strictObject({ create: z.boolean(), link: z.boolean(), pregens: z.boolean(), swap: z.boolean() })
    .partial()

/** Campanha de antes não tem o campo: tudo começa ligado, sem migração. */
export function characterOptionsOf(saved?: Partial<Record<CharacterOption, boolean | null>> | null): CharacterOptions {
    const on = (option: CharacterOption) => saved?.[option] !== false
    return { create: on("create"), link: on("link"), pregens: on("pregens"), swap: on("swap") }
}

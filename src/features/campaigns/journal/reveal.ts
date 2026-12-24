import { z } from "zod"
import type { JournalEntryDto } from "./types"
import type { JournalVisibilityMode } from "./constants"

/** Revelar, recolher e apresentar um documento (DND-138). */
const memberId = z.string().regex(/^[a-f\d]{24}$/i).toLowerCase()
const people = z.union([z.literal("all"), z.array(memberId).min(1, "Escolha quem recebe.").max(500)])
/** `present`: além de liberar a leitura, abre o documento na tela de quem está na mesa. */
export const revealSchema = z.strictObject({ to: people, present: z.boolean().default(false) })
export const withdrawSchema = z.strictObject({ from: people })
export const presentSchema = z.strictObject({ to: people })
export type Recipients = z.infer<typeof people>

/** O que o mestre confere antes de revelar. */
export interface RevealDto {
    entryId: string
    title: string
    revision: number
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    /** Jogadores que conseguem abrir o documento agora: já publicado para eles, com vínculo, conta ativa e permissão para jogar. */
    readers: string[]
    /** Há texto salvo que os jogadores ainda não leem: revelar também o libera. */
    pending: boolean
    /** O que passam a ler, do jeito que vão receber. Nulo quando algo impede, e `blocked` diz o quê. */
    copy: JournalEntryDto | null
    blocked: string | null
    /** A mesma imagem também foi compartilhada pela Biblioteca: recolher o documento não tira esse acesso. */
    shares: { id: string; name: string; revision: number }[]
}

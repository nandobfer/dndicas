import { randomId } from "@/lib/random-id"

/** Atalhos do lobby para o que já existe na aba Personagens: `pregens` leva até a lista; `open` abre uma ficha. */
export type CharacterAction = "create" | "pick" | "pregens"
export type CharacterRequest = { action: CharacterAction; operation: string } | { action: "open"; sheet: string; operation: string }

/** Cada clique é um pedido novo, mesmo repetindo o anterior. */
export const askCharacter = (action: CharacterAction): CharacterRequest => ({ action, operation: randomId() })
export const askSheet = (sheet: string): CharacterRequest => ({ action: "open", sheet, operation: randomId() })

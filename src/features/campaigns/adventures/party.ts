import type { Hero } from "../encounters/types"
import type { PlannedParty } from "../format/view"

/** Grupo previsto (DND-146): vale para a dificuldade enquanto não há fichas de jogadores, e nunca entra na mesa. Módulo puro. */
export const expectedHeroes = ({ size, level }: PlannedParty): Hero[] =>
    Array.from({ length: size }, (_, i) => ({ characterId: `previsto-${i + 1}`, name: `Personagem ${i + 1}`, owner: null, level, out: false, hp: null, exhaustion: 0, conditions: [], position: null, size: 1, tokenId: null, draftId: null, elsewhere: false }))
/** Personagem só previsto: não tem ficha nem entra na iniciativa. */
export const isExpected = ({ characterId }: Pick<Hero, "characterId">) => characterId.startsWith("previsto-")
export const countedHeroes = (heroes: Hero[], expected: PlannedParty | null) => (heroes.length || !expected ? heroes : expectedHeroes(expected))

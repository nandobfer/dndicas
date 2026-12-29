import { createContext } from "react"
import type { Choice, Linked } from "@/features/campaigns/combat/schema"

export type RollMode = Linked["mode"]
/** Lança a rolagem da ficha. Sem `mode`, vale a escolha de quem fornece o contexto. */
export const SheetRollContext = createContext<((choice: Choice, mode?: RollMode) => void) | null>(null)
/** Destino da rolagem no fim do rótulo ("Rolar Percepção em segredo"). Vazio na pública. */
export const SheetRollSuffix = createContext<(choice: Choice) => string>(() => "")
/**
 * Ficha de personagem na mesa: cada dado abre desvantagem e vantagem ao lado dele. Com `waiting`, os dados ficam à vista e não lançam.
 * Sem o contexto (NPC e fora da mesa), o dado é um botão só.
 */
export const SheetRollSet = createContext<{ waiting: boolean } | null>(null)
/** Esconde a dica de cálculo em volta do dado enquanto os três botões estão abertos: ela cobriria o da direita. */
export const SheetRollQuiet = createContext<((quiet: boolean) => void) | null>(null)

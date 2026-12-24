import type { ExpectedParty } from "../adventures/schema"
import type { Dimensions, Grid } from "../maps/schema"
import type { PrepContentOf } from "../session-prep/schema"
import type { OutcomeKind } from "./constants"
import type { Issue } from "./placement"
import type { EncounterPlan, Hero, RunResult, Unit, Wave } from "./types"

/** O que a tela do mestre recebe do encontro (DND-137). Jogador nunca lê isto. */
export interface EncounterSceneDto extends Dimensions {
    id: string
    name: string
    grid: Grid
    image: string
    /** Está na mesa agora. */
    live: boolean
    /** O mapa mudou depois que as posições foram marcadas. */
    stale: boolean
}
export interface EncounterDto extends Pick<EncounterPlan, "target" | "terrain" | "initiative" | "areas"> {
    campaignId: string
    sessionId: string
    blockId: string
    revision: number
    canEdit: boolean
    /** Cena do roteiro em que o encontro está. */
    place: { id: string; title: string } | null
    /** Como o roteiro escreveu: só leitura aqui. */
    script: PrepContentOf<"encounter">
    units: Unit[]
    heroes: Hero[]
    /** Grupo previsto pelo mestre: vale para a dificuldade enquanto não há personagens (DND-146). */
    expected?: ExpectedParty | null
    waves: (Omit<Wave, "appliedAt"> & { appliedAt: string | null })[]
    scene: EncounterSceneDto | null
    /** A cena escolhida foi excluída. */
    lost: boolean
    scenes: { id: string; name: string; linked: boolean; open: boolean }[]
    issues: Issue[]
    /** Problemas de posição que cada pedido vai encontrar; o mestre pode seguir assim mesmo. */
    problems: { start: Issue[]; waves: Record<string, Issue[]> }
    /** O que cada confirmação mostra, em uma impressão: o pedido a devolve, e o servidor recusa se algo mudou. */
    stamps: { start: string; waves: Record<string, string> }
    /** `mine`: este encontro está no combate aberto. `ends`: foi ele que o abriu e está sozinho nele, então pode encerrá-lo. */
    combat: { status: "preparing" | "running" | "ended"; mine: boolean; ends: boolean; round: number }
    started: string | null
    outcome: { kind: OutcomeKind; note: string; at: string } | null
}
export type EncounterRunDto = { result: RunResult; encounter: EncounterDto }

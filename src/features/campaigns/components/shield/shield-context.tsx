"use client"

import { createContext, useContext } from "react"
import type { PlayDto, PlayScriptDto } from "../../play/dto"
import type { PaceReading } from "../../play/pacing"
import type { PlayCommand, PlayState } from "../../play/types"
import type { SetShield, ShieldState } from "../../hooks/useShieldState"
import type { Campaign } from "../../types"

export interface Shield {
    campaign: Campaign
    script: PlayScriptDto
    /** `null`: só consultando o roteiro. */
    play: PlayDto | null
    /** O salvo com o que ainda está sendo enviado. */
    state: PlayState
    /** Os tempos da partida agora; `null`: ela não os guardou. */
    pacing: PaceReading | null
    /** Partida em andamento: marcas, cenas e pistas podem mudar. */
    running: boolean
    /** Registros também se corrigem depois de encerrada. */
    writable: boolean
    /** Sem conexão com a mesa: o que muda a mesa espera ela voltar. */
    paused: boolean
    /** Ainda há marcas e anotações a caminho do servidor. */
    unsent: boolean
    view: ShieldState
    set: SetShield
    send: (command: PlayCommand) => void
    openScript: (sessionId: string) => void
    /** A área Cenas da preparação. */
    openScenes: () => void
}
const Context = createContext<Shield | null>(null)
export const ShieldProvider = Context.Provider
export function useShield(): Shield {
    const value = useContext(Context)
    if (!value) throw new Error("useShield fora do escudo")
    return value
}

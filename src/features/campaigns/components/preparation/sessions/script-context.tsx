"use client"

import { createContext, useContext } from "react"
import type { SessionPrepActions } from "../../../hooks/useCampaignSessionPrep"
import type { JournalMentionDto } from "../../../journal/types"
import type { PlaceDto } from "../../../scene-prep/dto"
import type { PrepBlockDto, SessionPrepDto } from "../../../session-prep/dto"
import type { PrepContent } from "../../../session-prep/schema"

/** Texto do mestre ainda não salvo. Mora fora da página: trocar de sessão ou de aba não o apaga. */
export interface ScriptDraft {
    sessionId: string
    sceneId: string | null
    /** Como o mestre o chama no aviso de texto perdido. */
    title: string
    content: PrepContent
    /** O trecho como ele o via ao começar a escrever, para avisar se mudar por outra janela; nulo, trecho novo. */
    base: PrepContent | null
    /** Revisão que ele via ao começar a escrever; nula, trecho novo. */
    revision: number | null
    /** Registros escolhidos agora, que o roteiro salvo ainda não cita. */
    picked: readonly JournalMentionDto[]
    /** Nomes do catálogo escolhidos agora. */
    names: Readonly<Record<string, string>>
}

/** Nulo descarta; a função muda o que estiver lá na hora. */
export type SetDraft = (id: string, draft: ScriptDraft | null | ((now: ScriptDraft) => ScriptDraft)) => void

export type ScriptDialog =
    | { type: "rewrite"; mode: "redo" | "deepen" | "alternative"; target: { type: "scene" | "block"; id: string }; title: string }
    | { type: "scene"; id: string | null }
    | { type: "remove-scene"; id: string }
    | { type: "remove-block"; id: string }
    | { type: "place"; id: string }
    | { type: "versions"; blockId: string | null }

export interface ScriptScope {
    campaignId: string
    dto: SessionPrepDto
    /** O mestre pode mudar o roteiro. Com a IA trabalhando também: o que ele mexer fica, e o dela vira sugestão. */
    editable: boolean
    /** Dá para pedir algo à IA agora. */
    available: boolean
    running: boolean
    actions: SessionPrepActions
    drafts: ReadonlyMap<string, ScriptDraft>
    setDraft: SetDraft
    /** Trecho sendo salvo agora. */
    sending: string | null
    /** `over`: a versão salva que ele viu e decidiu trocar pela dele. */
    save: (id: string, over?: PrepBlockDto) => void
    /** Por que um trecho não foi salvo. */
    errors: ReadonlyMap<string, string>
    ask: (dialog: ScriptDialog) => void
    /** Lugar de cada cena (DND-136); ausente enquanto carrega. */
    places: ReadonlyMap<string, PlaceDto>
    openPlace: (sceneId: string) => void
    /** Abre a preparação de um encontro (DND-137). */
    openEncounter: (blockId: string) => void
    /** Leva a uma cena ou trecho da página. */
    show: (id: string) => void
}

const Scope = createContext<ScriptScope | null>(null)
export const ScriptProvider = Scope.Provider
export function useScript(): ScriptScope {
    const scope = useContext(Scope)
    if (!scope) throw new Error("Roteiro fora do contexto.")
    return scope
}

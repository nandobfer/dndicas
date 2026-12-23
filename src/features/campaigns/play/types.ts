import type { NoteKind, SceneMark } from "./constants"

/** O que muda durante a partida (DND-131). Cada item tem revisão própria: mexer num não atrapalha quem mexe em outro. */
export interface PlayNote {
    id: string
    kind: NoteKind
    text: string
    sceneId: string | null
    at: number
    revision: number
}
export interface PlayState {
    /** A cena em jogo, escolhida pelo mestre em qualquer ordem. */
    current: { sceneId: string | null; revision: number }
    scenes: Record<string, { mark: SceneMark | null; at: number; revision: number }>
    clues: Record<string, { found: boolean; sceneId: string | null; at: number; revision: number }>
    notes: PlayNote[]
}

export type PlayCommand =
    /** `sceneRevision`: a da marca que pôr em jogo tira; `null`, a cena não tinha marca. */
    | { type: "current"; sceneId: string | null; revision: number; sceneRevision: number | null }
    /** `currentRevision`: a da cena em jogo que a marca encerra; `null`, a cena marcada não estava em jogo. */
    | { type: "scene"; sceneId: string; mark: SceneMark | null; revision: number; currentRevision: number | null }
    | { type: "clue"; blockId: string; found: boolean; sceneId: string | null; revision: number }
    | { type: "note-add"; id: string; kind: NoteKind; text: string; sceneId: string | null }
    | { type: "note-edit"; id: string; kind: NoteKind; text: string; revision: number }
    | { type: "note-remove"; id: string; revision: number }

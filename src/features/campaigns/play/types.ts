import type { AdaptType } from "./adapt"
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
/** O que passou a valer naquele momento (DND-172). Vale até o item seguinte. */
export interface PaceMoment {
    at: number
    sceneId: string | null
    paused: boolean
}
export interface PaceSettings {
    on: boolean
    /** `clock`: hora combinada, que a pausa não muda. `played`: minutos de jogo, que a pausa empurra. */
    end: { type: "clock"; at: number } | { type: "played"; minutes: number } | null
    /** Cena do roteiro para a qual o tempo é guardado. */
    climax: string | null
    /** Minutos guardados por cena, no lugar da estimativa dela. */
    reserves: Record<string, number>
    /** Minutos depois da última cena. */
    epilogue: number
}
export interface PlayPace {
    /** Só as transições: o tempo sai das diferenças, e nada é gravado de minuto em minuto. */
    track: PaceMoment[]
    /** Partida de antes da DND-172: o primeiro trecho não diz em que cena o grupo estava. */
    legacy?: true
    clockRevision: number
    /** `null`: o mestre nunca acompanhou o ritmo nesta partida. */
    settings: PaceSettings | null
    settingsRevision: number
    /** Avisos dispensados, só os do ajuste de agora. */
    dismissed: string[]
}
export interface PlayState {
    /** A cena em jogo, escolhida pelo mestre em qualquer ordem. */
    current: { sceneId: string | null; revision: number }
    scenes: Record<string, { mark: SceneMark | null; at: number; revision: number }>
    clues: Record<string, { found: boolean; sceneId: string | null; at: number; revision: number }>
    notes: PlayNote[]
    /** Ausente nas partidas registradas depois, reconstruídas ou encerradas antes da DND-172. */
    pace?: PlayPace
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
    | { type: "pace-clock"; paused: boolean; revision: number }
    /** `base`: o ajuste que a tela mostrava, para reaplicar só o que o mestre mudou nele. Não vai para o servidor. */
    | { type: "pace-set"; settings: PaceSettings; base?: PaceSettings; revision: number }
    /** Sem revisão: a chave já diz de qual ajuste é o aviso. `setting`: a operação do ajuste, se ele ainda estava na fila; ausente, já valia no servidor. Não vai para lá. `offered`: ao ignorar uma sugestão de ajuste, os tipos que estavam à vista (vazio: só o aviso). */
    | { type: "pace-dismiss"; key: string; setting?: string; offered?: AdaptType[] }

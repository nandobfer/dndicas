/** Partida conduzida pelo Escudo do Mestre (DND-131). Não é a sessão planejada nem a gravação. Nada daqui chega aos jogadores. */

export const SCENE_MARKS = ["done", "postponed", "skipped"] as const
export type SceneMark = (typeof SCENE_MARKS)[number]
export const SCENE_MARK_LABELS: Record<SceneMark, string> = { done: "Concluída", postponed: "Adiada", skipped: "Pulada" }

export const NOTE_KINDS = ["fact", "note"] as const
export type NoteKind = (typeof NOTE_KINDS)[number]
export const NOTE_KIND_LABELS: Record<NoteKind, string> = { fact: "Fato", note: "Anotação" }

export const PLAY_LIMITS = {
    note: 2000,
    notes: 500,
    /** Comandos lembrados para que repetir um pedido não o aplique de novo. */
    operations: 300,
    versions: 50,
    recordings: 50,
    past: 50,
    /** Gravações recentes oferecidas para vincular. */
    linkable: 10,
} as const

export type ToolMode = "select" | "pan" | "pointer" | "measure" | "draw" | "text" | "note" | "edit" | "focus"

export const toolShortcuts: Record<string, { mode: ToolMode; label: string; ownerOnly?: boolean }> = {
    KeyV: { mode: "select", label: "V" },
    KeyH: { mode: "pan", label: "H" },
    KeyP: { mode: "pointer", label: "P" },
    KeyR: { mode: "measure", label: "R" },
    KeyD: { mode: "draw", label: "D" },
    KeyT: { mode: "text", label: "T" },
    KeyN: { mode: "note", label: "N" },
    KeyE: { mode: "edit", label: "E" },
    KeyC: { mode: "focus", label: "C", ownerOnly: true },
}

export function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false
    const tag = target.tagName.toLowerCase()
    return (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        (target as HTMLElement).isContentEditable ||
        target.closest("[contenteditable='true'], [role='textbox'], [role='dialog']") !== null
    )
}

/** Atalhos da mesa só valem sem modificadores e fora de campos de texto, seletores e diálogos. */
export function shortcutMode(e: KeyboardEvent, owner: boolean): ToolMode | null {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return null
    const item = toolShortcuts[e.code]
    if (!item || (item.ownerOnly && !owner)) return null
    return item.mode
}

/** Escolhe a ferramenta de desenho pelos números 1..7 quando o modo Desenhar está ativo. */
export const drawShortcuts: Record<string, string> = {
    Digit1: "pen",
    Digit2: "line",
    Digit3: "arrow",
    Digit4: "rect",
    Digit5: "circle",
    Digit6: "ellipse",
    Digit7: "square",
    Digit8: "polygon",
}

export type Action = { label: string; key?: string; run?: () => void; reason?: string; children?: Action[] }
export function commands(
    copy: (() => void) | undefined,
    paste: (() => void) | undefined,
    duplicate: (() => void) | undefined,
    remove: (() => void) | undefined,
    undo?: () => void,
    redo?: () => void,
) {
    return [
        { label: "Copiar", key: "Ctrl+C", run: copy },
        { label: "Colar aqui", key: "Ctrl+V", run: paste },
        { label: "Duplicar", key: "Ctrl+D", run: duplicate },
        { label: "Excluir", key: "Delete", run: remove },
        { label: "Desfazer", key: "Ctrl+Z", run: undo },
        { label: "Refazer", key: "Ctrl+Shift+Z", run: redo },
    ] satisfies Action[]
}
export function shortcut(actions: Action[], e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.repeat) return false
    const key =
        e.ctrlKey && !e.shiftKey && e.code === "KeyY"
            ? "Ctrl+Shift+Z"
            : `${e.ctrlKey || e.metaKey ? "Ctrl+" : ""}${e.shiftKey ? "Shift+" : ""}${e.code.replace(/^Key/, "")}`
    const action = actions.find((a) => a.key === key)
    if (!action?.run) return false
    action.run()
    return true
}

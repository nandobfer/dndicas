import type { LucideIcon } from "lucide-react"
export type Action = {
    label: string
    key?: string
    run?: () => void
    /** Motivo de estar desabilitada. */
    reason?: string
    children?: Action[]
    icon?: LucideIcon
    /** Texto de apoio de uma ação que continua disponível. */
    hint?: string
    /** Tokens contornados no mapa enquanto a ação está em foco. */
    affects?: string[]
    /** A ação reabre o menu em vez de fechá-lo. */
    keep?: boolean
    /** Não grava tokens nem troca a seleção: vale com alterações não aplicadas em Propriedades. */
    safe?: boolean
    /** Começa uma seção: separador antes da ação. */
    divide?: boolean
    danger?: boolean
}
export function commands(
    copy: (() => void) | undefined,
    paste: (() => void) | undefined,
    duplicate: (() => void) | undefined,
    remove: (() => void) | undefined,
    undo?: () => void,
    redo?: () => void,
) {
    return [
        { label: "Copiar", key: "Ctrl+C", run: copy, safe: true },
        { label: "Colar aqui", key: "Ctrl+V", run: paste },
        { label: "Duplicar", key: "Ctrl+D", run: duplicate },
        { label: "Excluir", key: "Delete", run: remove, danger: true },
        { label: "Desfazer", key: "Ctrl+Z", run: undo },
        { label: "Refazer", key: "Ctrl+Shift+Z", run: redo },
    ] satisfies Action[]
}
/** Passa por `guard` toda ação que pode desmontar as Propriedades. Com `asking`, o menu fecha para dar lugar à confirmação. */
export function guarded(actions: Action[], guard: (run: () => void) => void, asking: boolean): Action[] {
    return actions.map((action) => {
        if (action.safe) return action
        const { run, children, keep } = action
        return {
            ...action,
            keep: keep && !asking,
            run: run && (() => guard(run)),
            children: children && guarded(children, guard, asking),
        }
    })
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
/** Tecla de menu ou Shift+F10: o mesmo menu do botão direito. */
export const isMenuKey = (e: KeyboardEvent) => !e.defaultPrevented && !e.isComposing && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))

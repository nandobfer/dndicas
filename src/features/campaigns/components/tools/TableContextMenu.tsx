import { Fragment, type ReactNode } from "react"
import { createPortal } from "react-dom"
import {
    GlassDropdownMenu as Menu,
    GlassDropdownMenuTrigger as Trigger,
    GlassDropdownMenuContent as Content,
    GlassDropdownMenuItem as Item,
    GlassDropdownMenuLabel as Label,
    GlassDropdownMenuShortcut as Key,
    GlassDropdownMenuSub as Sub,
    GlassDropdownMenuSubTrigger as SubTrigger,
    GlassDropdownMenuSubContent as SubContent,
    GlassDropdownMenuSeparator as Separator,
    GlassDropdownMenuPortal as Portal,
} from "@/components/ui/glass-dropdown-menu"
import type { Action } from "../../table/editor/commands"
import type { Point } from "../../maps/geometry"
type Highlight = (ids: string[] | undefined) => void
/** Rótulo com o motivo ou o apoio embaixo. O apoio quebra linha: ele diz o que a ação vai mudar. */
function text(label: string, note?: string): ReactNode {
    if (!note) return <span className="max-w-56 truncate">{label}</span>
    return (
        <span className="flex max-w-56 flex-col">
            <span className="truncate">{label}</span>
            <span className="text-xs text-slate-400">{note}</span>
        </span>
    )
}
function rows(actions: Action[], highlight?: Highlight) {
    return actions.map(({ label, run, key, children, reason, hint, icon: Icon, affects, keep, divide, danger }, i) => (
        <Fragment key={i}>
            {divide && i > 0 && <Separator />}
            {children ? (
                <Sub>
                    <SubTrigger onFocus={() => highlight?.(affects)}>
                        {Icon && <Icon aria-hidden />}
                        {text(label, hint)}
                    </SubTrigger>
                    <Portal>
                        <SubContent collisionPadding={8} className="max-h-[75vh] overflow-auto bg-slate-950/85">
                            {rows(children, highlight)}
                        </SubContent>
                    </Portal>
                </Sub>
            ) : (
                <Item
                    onSelect={(e) => {
                        if (keep) e.preventDefault()
                        run?.()
                    }}
                    onFocus={() => highlight?.(affects)}
                    onBlur={() => highlight?.(undefined)}
                    disabled={!run}
                    title={reason}
                    className={danger ? "text-red-400 focus:bg-red-500/15 focus:text-red-300" : undefined}
                >
                    {Icon && <Icon aria-hidden />}
                    {text(label, reason ?? hint)}
                    {key && <Key>{key}</Key>}
                </Item>
            )}
        </Fragment>
    ))
}
export function TableContextMenu({
    point,
    title,
    actions,
    common,
    close,
    focus,
    highlight,
}: {
    point: Point
    /** Estado da seleção, só para o mestre. */
    title?: string
    actions: Action[]
    common: Action[]
    close: () => void
    focus: () => void
    /** Contorna no mapa os tokens da ação em foco. */
    highlight?: Highlight
}) {
    const groups = [common.filter((a) => !a.danger), common.filter((a) => a.danger)].filter((group) => group.length)
    return (
        <Menu
            open
            onOpenChange={(v) => {
                if (!v) close()
            }}
        >
            {/* Fora da janela da preparação: o `transform` dela viraria a origem do `fixed` e deslocaria o menu. */}
            {createPortal(
                <Trigger
                    tabIndex={-1}
                    aria-label="Ações da mesa"
                    className="pointer-events-none fixed size-px"
                    style={{ left: point.x, top: point.y }}
                />,
                document.body,
            )}
            <Content
                align="start"
                collisionPadding={8}
                className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-auto bg-slate-950/80"
                onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                }}
                onCloseAutoFocus={(e) => {
                    e.preventDefault()
                    focus()
                }}
            >
                {title && (
                    <>
                        <Label className="max-w-64 break-words normal-case tracking-normal text-white/70">{title}</Label>
                        <Separator />
                    </>
                )}
                {rows(actions, highlight)}
                {groups.map((group, i) => (
                    <Fragment key={i}>
                        {(i > 0 || !!actions.length) && <Separator />}
                        {rows(group, highlight)}
                    </Fragment>
                ))}
            </Content>
        </Menu>
    )
}

import {
    GlassDropdownMenu as Menu,
    GlassDropdownMenuTrigger as Trigger,
    GlassDropdownMenuContent as Content,
    GlassDropdownMenuItem as Item,
    GlassDropdownMenuShortcut as Key,
    GlassDropdownMenuSub as Sub,
    GlassDropdownMenuSubTrigger as SubTrigger,
    GlassDropdownMenuSubContent as SubContent,
    GlassDropdownMenuSeparator as Separator,
} from "@/components/ui/glass-dropdown-menu"
import type { Action } from "../../table/editor/commands"
import type { Point } from "../../maps/geometry"
function rows(actions: Action[]) {
    return actions.map(({ label, run, key, children, reason }, i) =>
        children ? (
            <Sub key={i}>
                <SubTrigger>{label}</SubTrigger>
                <Portal>
                    <SubContent collisionPadding={8} className="max-h-[75vh] overflow-auto bg-slate-950/85">
                        {rows(children)}
                    </SubContent>
                </Portal>
            </Sub>
        ) : (
            <Item key={i} onSelect={run} disabled={!run} title={reason}>
                {reason ? (
                    <span className="flex max-w-56 flex-col">
                        <span className="truncate">{label}</span>
                        <span className="text-xs text-slate-400">{reason}</span>
                    </span>
                ) : (
                    <span className="max-w-56 truncate">{label}</span>
                )}
                {key && <Key>{key}</Key>}
            </Item>
        ),
    )
}
export function TableContextMenu({
    point,
    actions,
    common,
    close,
    focus,
}: {
    point: Point
    actions: Action[]
    common: Action[]
    close: () => void
    focus: () => void
}) {
    return (
        <Menu
            open
            onOpenChange={(v) => {
                if (!v) close()
            }}
        >
            <Trigger
                tabIndex={-1}
                aria-label="Ações da mesa"
                className="pointer-events-none fixed size-px"
                style={{ left: point.x, top: point.y }}
            />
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
                {rows(actions)}
                <Separator />
                {rows(common)}
            </Content>
        </Menu>
    )
}
import { GlassDropdownMenuPortal as Portal } from "@/components/ui/glass-dropdown-menu"

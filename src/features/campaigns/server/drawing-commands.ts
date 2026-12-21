import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { canEdit } from "../drawings/permissions"
import { translateShape } from "../drawings/geometry"
import type { Command, Drawing, Shape } from "../drawings/schema"
import type { DrawingChange } from "../models/table-operations"
import type { Group } from "../table/editor/schema"
import { conflict } from "./token-scenes"
export function drawingChanges(
    cmd: Command | Group,
    items: Map<string, Drawing>,
    author: string,
    owner: boolean,
    revision: number,
    size: number,
    authorName?: string,
): DrawingChange[] {
    const create = (shape: Shape) => {
        const id = String(new Types.ObjectId())
        return { id, before: null, after: { id, author, ...(authorName ? { authorName } : {}), revision: revision + 1, shape } }
    }
    if (cmd.action === "create") return [create(cmd.shape)]
    const denied = () => new DomainError(403, "Você não pode alterar desenhos de outra pessoa.")
    if (cmd.action === "clear") {
        if (cmd.all && !owner) throw denied()
        if (cmd.revision !== revision) throw conflict()
        return [...items.values()].filter((d) => cmd.all || d.author === author).map((before) => ({ id: before.id, before, after: null }))
    }
    const targets = "targets" in cmd ? cmd.targets.filter((r) => r.type === "drawing") : [cmd]
    return targets.map(({ id, revision }) => {
        const before = items.get(id)
        if (!before || before.revision !== revision) throw conflict()
        if (!canEdit(before, author, owner)) throw denied()
        if (cmd.action === "delete") return { id, before, after: null }
        const shape = cmd.action === "edit" ? cmd.shape : translateShape(before.shape, cmd.delta ?? { x: size, y: size })
        if (cmd.action === "duplicate" || cmd.action === "paste") return create(shape)
        return { id, before, after: { ...before, shape } }
    })
}

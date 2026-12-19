import type { Shape } from "./schema"
export const visible = (t: Shape) => !t.hidden && t.layer !== "master" && t.kind !== "pseudo"
export function capabilities(t: Shape, owner: boolean, ownCharacter: boolean, delegated: boolean) {
    return { canMove: !t.locked && (owner || ownCharacter || delegated), canFrame: t.kind !== "pseudo" && (owner || ownCharacter) }
}

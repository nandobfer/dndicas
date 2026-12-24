import type { Command } from "../tokens/schema"
import { attemptMeter } from "./attempt-meter"

/** Um registro por tentativa de mostrar ou ocultar (DND-160): alcance, resultado e tempo da transação. */
export function visibilityMeter(cmd: Pick<Command, "action"> | undefined) {
    const scope = cmd?.action === "visibility" ? (cmd as Extract<Command, { action: "visibility" }>).scope : undefined
    return attemptMeter(
        scope ? { module: "campaign-tokens", operation: "tokens/visibilidade", message: "Tentativa de mostrar ou ocultar tokens.", labels: { scope } } : undefined,
    )
}

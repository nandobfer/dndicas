import { isAxiosError } from "axios"
import { MoveBlocked, isMoveBlockedResponse } from "../../barriers/blocked"
import type { MoveOutcome } from "../../engine/telemetry"
import { CommandRefused, UnconfirmedOperation } from "./errors"

/** Como terminou, para o Diagnóstico, um movimento que não foi confirmado. */
export function moveOutcome(error: unknown): MoveOutcome {
    if (error instanceof UnconfirmedOperation) return "uncertain"
    if (error instanceof MoveBlocked || error instanceof CommandRefused || isMoveBlockedResponse(error)) return "refused"
    return isAxiosError(error) && error.response && error.response.status < 500 && error.response.status !== 408 ? "refused" : "failed"
}

import { api } from "@/lib/api"
import type { Intent, Entry } from "../../dice/schema"
import type { TableSession } from "./session"

export function sendRoll(room: TableSession, input: Intent | import("../../combat/schema").Linked) {
    room.send({ type: "key" in input ? "sheet-roll" : "dice-roll", ...input })
}
export async function lookupRoll(base: string, operation: string, signal: AbortSignal): Promise<{ entry: Entry | null; recorded?: boolean }> {
    return (await api.get(`${base}/${operation}`, { signal })).data.data
}

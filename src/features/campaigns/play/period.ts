import { format, parse } from "date-fns"

/** Dia e horários escolhidos na tela, no fuso de quem registra. Módulo puro. */
export const dayOf = (at: number) => format(at, "yyyy-MM-dd")
export const clockOf = (at: number) => format(at, "HH:mm")

/** O fim antes do começo é do dia seguinte: a sessão atravessou a meia-noite. */
export function periodOf(day: string, start: string, end: string, now = Date.now()): { startedAt: number; endedAt: number; overnight: boolean; future: boolean } | null {
    const at = (clock: string) => parse(`${day} ${clock}`, "yyyy-MM-dd HH:mm", new Date(0))
    const from = at(start)
    const to = at(end)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null
    const overnight = to < from
    if (overnight) to.setDate(to.getDate() + 1)
    return { startedAt: from.getTime(), endedAt: to.getTime(), overnight, future: from.getTime() > now }
}

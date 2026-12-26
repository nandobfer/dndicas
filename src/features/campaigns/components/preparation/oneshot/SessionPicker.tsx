"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { PrepSessionDto } from "../../../session-prep/dto"
import type { PreparationNavigation } from "../preparation-navigation"

/** A sessão que as abas da one-shot mostram: a escolhida, se ainda está no plano, ou a primeira por jogar. */
export const currentSession = (sessions: readonly PrepSessionDto[], chosen: string | null) =>
    sessions.find((session) => session.id === chosen)?.id ?? (sessions.find((session) => !session.lived) ?? sessions.at(-1))?.id ?? null

/** Com uma sessão só não há o que escolher. */
export function SessionPicker({ sessions, value, chapters, navigation }: { sessions: readonly PrepSessionDto[]; value: string; /** O nome do capítulo só ajuda quando há mais de um. */ chapters: boolean; navigation: PreparationNavigation }) {
    const { part } = navigation.location
    if (sessions.length < 2) return null
    return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-white/60">Sessão</span>
            <Select value={value} onValueChange={(script) => navigation.go({ script, part, encounter: null })}>
                <SelectTrigger className="w-full max-w-md" aria-label="Sessão">
                    <SelectValue placeholder="Escolha a sessão" />
                </SelectTrigger>
                <SelectContent>
                    {sessions.map((session, i) => (
                        <SelectItem key={session.id} value={session.id}>
                            {`${i + 1}. ${session.title}${chapters ? ` · ${session.chapter.title}` : ""}${session.lived ? " · já jogada" : ""}`}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}

"use client"

import { Eye } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { JournalMemberOption } from "../../journal/types"

const MASTER = "mestre"

/** Escolhe de quem é a leitura. `value`: o vínculo do jogador; `null` = o mestre. */
export function ViewAsSelect({ members, value, onChange }: { members: readonly JournalMemberOption[]; value: string | null; onChange: (memberId: string | null) => void }) {
    if (!members.length) return null
    return (
        <Select value={value ?? MASTER} onValueChange={(next) => onChange(next === MASTER ? null : next)}>
            <SelectTrigger className="h-9 w-52" aria-label="Ver como">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={MASTER}>Ver como mestre</SelectItem>
                {members.map((member) => (
                    <SelectItem key={member.memberId} value={member.memberId}>
                        Ver como {member.name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

export function ViewAsNotice({ name, notes = false }: { name: string; /** A tela também tem as notas particulares da pessoa. */ notes?: boolean }) {
    return (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-sm text-sky-100">
            <Eye className="size-4 shrink-0" aria-hidden />
            <span>
                Você vê exatamente o que {name} recebe. A edição fica desligada.
                {notes && ` Das notas, só as que ${name} compartilhou com você.`}
            </span>
        </p>
    )
}

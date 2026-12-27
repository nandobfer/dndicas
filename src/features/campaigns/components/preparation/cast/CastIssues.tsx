"use client"

import { Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { CastMemberDto, CastSheetDto } from "../../../cast/dto"
import { issueId, issueText } from "../../../cast/issues"
import type { CastActions } from "../../../hooks/useCampaignCast"
import { Part } from "./cast-ui"

interface Props {
    member: CastMemberDto
    editable: boolean
    busy: boolean
    ai: boolean
    actions: CastActions
    onSheet: (sheet: CastSheetDto) => void
    onFix: () => void
}

/** Os dois PV que a ficha traz, e o mestre dizendo qual vale (DND-181). */
export function CastIssues({ member, editable, busy, ai, actions, onSheet, onFix }: Props) {
    if (!member.issues.length) return null
    const sheets = member.sheets.filter((sheet) => sheet.state === "ready")
    const lives = [...new Set(sheets.flatMap((sheet) => sheet.hp?.max ?? []))]
    const written = member.issues.find((issue) => issue.kind === "life")?.written ?? null
    const { available, tried } = member.fix
    return (
        <Part title="Precisa de decisão" hint={member.count > 1 ? "Vale para as fichas do grupo que têm este conflito." : undefined}>
            <ul className="space-y-1 text-sm text-amber-200">
                {member.issues.map((issue) => (
                    <li key={issueId(issue)}>{issueText(issue)}</li>
                ))}
            </ul>
            <p className="text-xs text-white/60">
                {lives.length === 1 ? `Na mesa ela entra com ${lives[0]} PV.` : "Cada ficha entra na mesa com o próprio PV."} A escolha muda só o PV: a fórmula continua como está.
            </p>
            {editable && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void actions.life(member, { use: "current" })}>
                        {lives.length === 1 ? `Usar ${lives[0]} PV` : "Ficar com o PV atual"}
                    </Button>
                    {written !== null && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void actions.life(member, { use: "written" })}>
                            Usar {written} PV
                        </Button>
                    )}
                    {sheets[0]?.npcId && (
                        <Button size="sm" variant="ghost" onClick={() => onSheet(sheets[0]!)}>
                            Abrir a ficha
                        </Button>
                    )}
                    {(available || tried) && (
                        <Button size="sm" variant="ghost" disabled={busy || !ai} onClick={onFix}>
                            <Sparkles aria-hidden /> {tried ? "Tentar corrigir de novo…" : "Corrigir…"}
                        </Button>
                    )}
                </div>
            )}
            {tried && <p className="text-xs text-white/60">A correção automática não resolveu: ela só escolhe um valor quando o material ou a orientação da ficha diz o PV. Tentar de novo é um novo pedido à IA, com custo.</p>}
        </Part>
    )
}

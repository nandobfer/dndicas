"use client"

import { ListChecks } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { timeOptions, timeText, type PlayTime } from "../../../format/budget"
import { durationText } from "../../../chapters/view"

/** Saídas para o essencial que não cabe (DND-169): mais tempo de jogo ou menos coisa. A conta é do servidor e da tela, sem IA, e nada muda sem o clique do mestre. */
export function FitOptions({ time, required, choosing, busy, onTime, onChoosing }: { time: PlayTime; required: number; choosing: boolean; busy: boolean; onTime: (time: { sessions: number; minutes: number }) => void; onChoosing: (choosing: boolean) => void }) {
    return (
        <div className="space-y-1.5">
            <div role="group" aria-label="Para caber" className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-white/70">Para caber:</span>
                {timeOptions(time, required).map((option) => (
                    <Button key={`${option.sessions}:${option.minutes}`} type="button" size="sm" variant="outline" disabled={busy} onClick={() => onTime(option)}>
                        {option.sessions === time.sessions ? `${option.sessions === 1 ? "Sessão" : "Sessões"} de ${durationText(option.minutes)}` : timeText(option)}
                    </Button>
                ))}
                <Button type="button" size="sm" variant={choosing ? "default" : "outline"} aria-pressed={choosing} onClick={() => onChoosing(!choosing)}>
                    <ListChecks aria-hidden /> Escolher o que reservar
                </Button>
            </div>
            <p className="text-xs text-white/50">Mudar o tempo atualiza também o previsto da campanha. Se preferir, siga assim mesmo: isto é só um aviso.</p>
        </div>
    )
}

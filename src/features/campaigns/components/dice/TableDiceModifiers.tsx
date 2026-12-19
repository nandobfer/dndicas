import { X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { TableDice, Part } from "../../hooks/useCampaignDice"
import { MAX_PARTS } from "../../dice/composition"

export function TableDiceModifiers({ d }: { d: TableDice }) {
    const { parts } = d.draft
    const set = (parts: Part[]) => d.edit({ ...d.draft, parts })
    const field = "min-w-0 rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-sm"
    return (
        <div className="grid gap-1 p-1">
            {parts.map((p, i) => (
                <div key={i} className="flex gap-1">
                    <input
                        className={`${field} flex-1`}
                        aria-label={`Nome ${i + 1}`}
                        maxLength={60}
                        placeholder={`Modificador ${i + 1}`}
                        value={p.label}
                        onChange={(e) => set(parts.map((v, j) => (j === i ? { ...p, label: e.target.value } : v)))}
                    />
                    <input
                        className={`${field} w-20`}
                        aria-label={`Valor ${i + 1}`}
                        inputMode="text"
                        value={p.value}
                        onChange={(e) => {
                            const value = e.target.value
                            if (/^[+-]?\d{0,3}$/.test(value)) set(parts.map((v, j) => (j === i ? { ...p, value } : v)))
                        }}
                    />
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remover modificador ${i + 1}`}
                        onClick={() => set(parts.filter((_, j) => i !== j))}
                    >
                        <X />
                    </Button>
                </div>
            ))}
            <Button
                variant="secondary"
                size="sm"
                disabled={parts.length >= MAX_PARTS}
                onClick={() => set([...parts, { label: "", value: "+1" }])}
            >
                Adicionar modificador
            </Button>
        </div>
    )
}

import { useId } from "react"
import { EyeOff } from "lucide-react"
import { Checkbox } from "@/core/ui/checkbox"

/** Segunda confirmação de uma imagem “Só mestre”: o arquivo vai inteiro para o jogador. O servidor também exige. */
export function MasterOnlyCheck({ names, checked, onChange }: { names: readonly string[]; checked: boolean; onChange: (checked: boolean) => void }) {
    const id = useId()
    if (!names.length) return null
    return (
        <div role="group" aria-label="Imagem só do mestre" className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100">
            <p className="flex items-start gap-2">
                <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">
                    {names.map((name) => `“${name}”`).join(", ")} {names.length > 1 ? "estão marcadas" : "está marcada"} como “Só mestre”. A imagem vai inteira para os jogadores, com rótulos e segredos impressos.
                </span>
            </p>
            <label htmlFor={id} className="flex cursor-pointer items-center gap-2">
                <Checkbox id={id} checked={checked} onCheckedChange={(on) => onChange(on === true)} /> Mostrar aos jogadores mesmo assim
            </label>
        </div>
    )
}

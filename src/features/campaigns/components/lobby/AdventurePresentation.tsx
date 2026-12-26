import type { PublicPresentation } from "../../presentation/types"
import { presentationFacts } from "../../presentation/view"

/** A apresentação como o convidado e o jogador leem. A prévia do mestre é este mesmo desenho. */
export function AdventurePresentation({ presentation }: { presentation: PublicPresentation }) {
    return (
        <div className="min-w-0 space-y-4 text-left">
            {presentation.synopsis && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-white/85">{presentation.synopsis}</p>}
            <dl className="flex flex-wrap gap-2">
                {presentationFacts(presentation).map(({ label, value }) => (
                    <div key={label} className="min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5">
                        <dt className="text-xs text-white/60">{label}</dt>
                        <dd className="break-words text-sm font-medium text-white">{value}</dd>
                    </div>
                ))}
            </dl>
        </div>
    )
}

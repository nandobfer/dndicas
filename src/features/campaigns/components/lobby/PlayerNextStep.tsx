"use client"

import { useState } from "react"
import { CircleCheck, FilePlus2, Flag, Link2, Loader2, UserRoundCheck } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { characterOptionsOf } from "../../character-options"
import type { useCampaignReadiness } from "../../hooks/useCampaignReadiness"
import { lostReason, nextStep } from "../../readiness/view"
import type { Campaign } from "../../types"
import { LobbySection } from "./lobby-ui"
import type { CharacterAction } from "./character-request"

/** O único próximo passo do jogador: ter um personagem e, depois, avisar que está pronto. */
export function PlayerNextStep({ campaign, readiness, go }: { campaign: Campaign; readiness: ReturnType<typeof useCampaignReadiness>; go: (action: CharacterAction) => void }) {
    const { query, data, setReady, pending } = readiness
    const me = data?.me
    const [seen, see] = useState(me)
    const [lost, tell] = useState<string | null>(null)
    // Quem desistiu sabe por quê: o motivo só aparece para o que mudou sem a pessoa pedir.
    const [asked, ask] = useState(false)
    if (me !== seen) {
        see(me)
        if (me?.ready) tell(null)
        else if (asked) ask(false)
        else tell(lostReason(seen, me) ?? lost)
    }
    const step = me && nextStep(me, characterOptionsOf(campaign.characterOptions))
    const change = (ready: boolean) => {
        ask(!ready)
        tell(null)
        setReady(ready, { onError: () => ask(false) })
    }
    const names = me?.characters.map(({ name }) => name).join(", ")
    return (
        <LobbySection title="Seu próximo passo" icon={Flag}>
            {!step ? (
                query.isError ? (
                    <ErrorState size="sm" title="Não foi possível ver o seu próximo passo" onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                ) : (
                    <div role="status" aria-label="Carregando o seu próximo passo" className="space-y-3">
                        <Skeleton className="h-4 w-full max-w-md" />
                        <Skeleton className="h-9 w-36" />
                    </div>
                )
            ) : (
                <>
                    <div aria-live="polite" className="space-y-2 text-sm">
                        {lost && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-100">{lost}</p>}
                        {step.kind === "character" && <p className="text-white/80">Escolha quem você vai jogar. Depois, é só avisar que está pronto.</p>}
                        {step.kind === "blocked" && <p className="text-white/80">{step.why}</p>}
                        {step.kind === "confirm" && <p className="break-words text-white/80">Você vai jogar com {names}. Avise o mestre quando estiver pronto para a próxima sessão.</p>}
                        {step.kind === "ready" && (
                            <p className="flex items-start gap-2 font-medium text-emerald-300">
                                <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                                <span className="min-w-0 break-words">Você está pronto com {names}. O mestre já sabe.</span>
                            </p>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {step.kind === "character" && (
                            <>
                                {step.pregens && (
                                    <Button onClick={() => go("pregens")}>
                                        <UserRoundCheck aria-hidden /> Escolher um personagem preparado
                                    </Button>
                                )}
                                {step.create && (
                                    <Button variant={step.pregens ? "outline" : "default"} onClick={() => go("create")}>
                                        <FilePlus2 aria-hidden /> Criar personagem
                                    </Button>
                                )}
                                {step.link && (
                                    <Button variant={step.pregens || step.create ? "outline" : "default"} onClick={() => go("pick")}>
                                        <Link2 aria-hidden /> Usar uma ficha minha
                                    </Button>
                                )}
                            </>
                        )}
                        {(step.kind === "confirm" || step.kind === "ready") && (
                            // Um botão só nos dois estados: quem confirma pelo teclado não perde o foco.
                            <Button variant={step.kind === "ready" ? "outline" : "default"} aria-disabled={pending} onClick={() => !pending && change(step.kind === "confirm")}>
                                {pending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : step.kind === "confirm" && <CircleCheck aria-hidden />}
                                {step.kind === "ready" ? "Ainda não estou pronto" : "Estou pronto"}
                            </Button>
                        )}
                    </div>
                    {query.isError && (
                        <p role="alert" className="text-xs text-amber-200">
                            Não foi possível atualizar. O que aparece aqui pode ter mudado.
                        </p>
                    )}
                </>
            )}
        </LobbySection>
    )
}

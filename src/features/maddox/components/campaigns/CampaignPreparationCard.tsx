"use client"

import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { GlassCard, GlassCardContent } from "@/components/ui/glass-card"
import { StructureSteps } from "@/features/campaigns/components/preparation/structure/StructureProgress"
import { STRUCTURE_STAGES } from "@/features/campaigns/structure/constants"
import { usePlanCommand } from "../../hooks/useMaddoxCampaigns"
import type { Preparation } from "../../plan-types"

export function CampaignPreparationCard({ id, plan }: { id: string; plan: Preparation }) {
    const mutation = usePlanCommand(id)
    const [answer, setAnswer] = useState("")
    const [confirm, setConfirm] = useState(false)
    const { revision, ready, state, stage } = plan
    const failed = state === "failed"
    const waiting = state === "awaiting-preference"
    const checking = state === "validating" || state === "applying"
    return <GlassCard animate={false}>
        <GlassCardContent className="space-y-3 pt-6 text-sm">
            <div role={failed ? "alert" : "status"} aria-busy={!ready && !failed && !waiting} className="space-y-3">
                <h3 className="text-base font-semibold">{ready ? "A aventura está pronta" : failed ? "A preparação foi interrompida." : waiting ? "Aguardando uma preferência do dono" : checking ? "Conferindo a aventura" : "Preparando a aventura"}</h3>
                {!ready && <p>{failed ? "O que já ficou pronto está guardado. Você pode continuar a entrevista do seu personagem." : "Cenário confirmado. Você já pode criar seu personagem. O Maddox continuará trabalhando mesmo que você saia desta tela."}</p>}
                {state === "queued" && <p>Preparação na fila.</p>}
                {state === "running" && stage && <StructureSteps stage={stage} stages={STRUCTURE_STAGES.filter(s => s === stage || ["foundation","cast","outline","milestones"].includes(s))} />}
                {plan.configuration && <p>Peça a quem administra o Dndicas para conferir o Estruturador na central de IA.</p>}
                {plan.uncertain && <p>O envio anterior pode ter sido cobrado. Reenviar pode gerar outra cobrança.</p>}
            </div>
            {plan.retry && <Button disabled={mutation.isPending} onClick={() => {
                if (plan.uncertain && !confirm) return setConfirm(true)
                setConfirm(false)
                mutation.mutate({ revision, confirmCharge: confirm })
            }}>{confirm ? "Confirmar reenvio com possível cobrança" : "Retomar preparação"}</Button>}
            {plan.question && <form className="space-y-2" onSubmit={event => { event.preventDefault(); mutation.mutate({ revision, answer: answer.trim() }) }}>
                <label>{plan.question}<textarea className="block w-full rounded-lg border bg-transparent p-2" value={answer} onChange={e => setAnswer(e.target.value)} /></label>
                <Button disabled={!answer.trim() || mutation.isPending}>Responder ao Maddox</Button>
            </form>}
        </GlassCardContent>
    </GlassCard>
}

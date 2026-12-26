"use client"

import { useState } from "react"
import { ArrowRight, Square } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import type { OneShotActions } from "../../../hooks/useCampaignOneShot"
import { ONE_SHOT_LIMITS, ONE_SHOT_STEP_LABELS } from "../../../oneshot/constants"
import type { OneShotRunDto } from "../../../oneshot/dto"
import { costText } from "../materials/materials-ui"
import { LimitField, parseLimit } from "../ready/LimitField"
import { Facts } from "./DecisionDialog"

/** A próxima etapa passaria do teto, ou não tem preço para comparar com ele (DND-174). Nada é gasto antes da resposta. */
export function BudgetDialog({ run, actions, onClose }: { run: OneShotRunDto; actions: OneShotActions; onClose: () => void }) {
    const usd = run.pause?.usd ?? null
    const [limited, limit] = useState(usd !== null)
    const [typed, setTyped] = useState(String(Math.min(ONE_SHOT_LIMITS.maxUsd, Math.max(run.limitUsd ?? 0, Math.ceil(run.spent.usd + (usd ?? 0)) + 1))))
    const limitUsd = limited ? parseLimit(typed) : null
    const step = run.step ? ONE_SHOT_STEP_LABELS[run.step] : "A próxima etapa"
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="xl" data-testid="one-shot-budget">
                <GlassModalHeader>
                    <GlassModalTitle>Autorizar gasto</GlassModalTitle>
                    <GlassModalDescription>{usd === null ? `Não há como saber antes quanto a etapa “${step}” vai custar, então não dá para compará-la com o teto.` : `A etapa “${step}” passaria do teto que você definiu.`}</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4 text-sm">
                    <Facts
                        rows={[
                            { label: "Teto", value: costText(run.limitUsd) },
                            { label: "Gasto até agora", value: costText(run.spent.usd) },
                            { label: "Previsto da etapa", value: usd === null ? "Sem estimativa" : costText(usd) },
                        ]}
                    />
                    <LimitField limited={limited} typed={typed} onLimited={limit} onTyped={setTyped} hint={usd === null ? "Com um teto, esta etapa volta a parar aqui. Desligue para seguir sem teto." : "Aumente o teto ou desligue para seguir sem ele."} />
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" className="mr-auto" disabled={actions.busy} onClick={() => void actions.cancel(run.id).then((done) => done && onClose())}>
                        <Square aria-hidden /> Encerrar aqui
                    </Button>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Depois
                    </Button>
                    <Button disabled={actions.busy || (limited && limitUsd === null)} onClick={() => void actions.budget(run.id, limitUsd).then((done) => done && onClose())}>
                        Continuar <ArrowRight aria-hidden />
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

"use client"

import { useState } from "react"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { SceneActivation } from "../../hooks/useActivateScene"
import { MasterOnlyCheck } from "../preparation/scene-prep/MasterOnlyCheck"

/** A única pergunta ao ativar uma cena: um mapa “Só mestre” vai inteiro para os jogadores. */
export function ActivateSceneDialog({ activation }: { activation: SceneActivation }) {
    const { question } = activation
    return question ? <Question key={question.publication} question={question} activation={activation} /> : null
}

function Question({ question, activation }: { question: NonNullable<SceneActivation["question"]>; activation: SceneActivation }) {
    const [allowed, allow] = useState(false)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && activation.cancel()}
            title={`Mostrar “${question.name}” aos jogadores?`}
            description="Se você voltar, a mesa continua como está."
            confirmLabel="Ativar cena"
            pending={!!activation.sending}
            confirmDisabled={!allowed}
            onConfirm={activation.confirm}
        >
            <MasterOnlyCheck names={question.secret} checked={allowed} onChange={allow} />
            {question.error && (
                <p role="alert" className="text-sm text-amber-200">
                    {question.error}
                </p>
            )}
        </ConfirmDialog>
    )
}

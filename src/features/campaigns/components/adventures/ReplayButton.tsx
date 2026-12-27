"use client"

import { useId, useState, type ComponentProps } from "react"
import { RotateCw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { looksOneShot } from "../../oneshot/rules"
import type { Campaign } from "../../types"
import { CopyWizard } from "./CopyWizard"

export const REPLAY_LABEL = "Jogar novamente com outro grupo"

/** Começa uma campanha nova com a preparação desta (DND-179), só para o dono. */
export function ReplayButton({ source, ...props }: { source: Pick<Campaign, "id" | "name" | "kind" | "format"> } & Pick<ComponentProps<typeof Button>, "size" | "variant" | "className">) {
    const [open, show] = useState(false)
    const hint = useId()
    // Na biblioteca, este botão fica no lugar de "Criar one-shot": ele diz o que nasce daqui (DND-182).
    const fresh = source.kind === "adventure" && looksOneShot(source)
    return (
        <>
            <Button type="button" {...props} aria-describedby={fresh ? hint : undefined} onClick={() => show(true)}>
                <RotateCw aria-hidden /> {REPLAY_LABEL}
            </Button>
            {fresh && (
                <span id={hint} className="self-center text-xs text-white/60">
                    Cria uma one-shot nova
                </span>
            )}
            {open && <CopyWizard kind="campaign" replay source={{ id: source.id, name: source.name, format: source.format }} close={() => show(false)} />}
        </>
    )
}

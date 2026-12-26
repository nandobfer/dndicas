"use client"

import { useState, type ComponentProps } from "react"
import { RotateCw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { CopyWizard } from "./CopyWizard"

export const REPLAY_LABEL = "Jogar novamente com outro grupo"

/** Começa uma campanha nova com a preparação desta (DND-179), só para o dono. */
export function ReplayButton({ source, ...props }: { source: { id: string; name: string } } & Pick<ComponentProps<typeof Button>, "size" | "variant" | "className">) {
    const [open, show] = useState(false)
    return (
        <>
            <Button type="button" {...props} onClick={() => show(true)}>
                <RotateCw aria-hidden /> {REPLAY_LABEL}
            </Button>
            {open && <CopyWizard kind="campaign" replay source={{ id: source.id, name: source.name }} close={() => show(false)} />}
        </>
    )
}

"use client"

import { useId, useState } from "react"
import { Lightbulb } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { cn } from "@/lib/utils"
import { ALOUD_BLOCKS } from "../../session-prep/constants"
import type { PrepBlockDto } from "../../session-prep/dto"
import { ClueDiscovery } from "./ClueDiscovery"
import { BlockHeading } from "../preparation/sessions/BlockCard"
import { BlockText } from "../preparation/sessions/BlockText"
import { useShield } from "./shield-context"

const NO_TRACE: never[] = []

/** Um trecho do roteiro durante a partida: só para ler. Uma pista também diz se o grupo já a descobriu. */
export function ShieldBlock({ block }: { block: PrepBlockDto }) {
    const { campaign, script } = useShield()
    const heading = useId()
    const { kind, title } = block.content
    return (
        <article aria-labelledby={heading} data-testid="shield-block" data-kind={kind} className={cn("space-y-2 rounded-xl border border-white/10 bg-zinc-950/60 p-3", ALOUD_BLOCKS.has(kind) && "border-l-4 border-l-amber-300/60", kind === "notes" && "border-dashed")}>
            <BlockHeading id={heading} kind={kind} title={title} />
            <BlockText content={block.content} trace={NO_TRACE} known={{ ...script, campaignId: campaign.id }} />
            {kind === "clue" && <ClueCheck block={block} />}
        </article>
    )
}

export function ClueCheck({ block }: { block: PrepBlockDto }) {
    const { campaign, play, state, running, send } = useShield()
    const id = useId()
    const [telling, setTelling] = useState(false)
    if (!play) return null
    const clue = state.clues[block.id]
    return (
        <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm pointer-coarse:min-h-11">
            <Checkbox id={id} checked={clue?.found ?? false} disabled={!running} onCheckedChange={(found) => send({ type: "clue", blockId: block.id, found: found === true, sceneId: state.current.sceneId, revision: clue?.revision ?? 0 })} />
            <label htmlFor={id} className={running ? "cursor-pointer" : "opacity-70"}>
                O grupo descobriu
            </label>
            {clue?.found && campaign.status === "active" && (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setTelling(true)}>
                    <Lightbulb aria-hidden /> Contar no diário
                </Button>
            )}
            {telling && <ClueDiscovery block={block} sceneId={clue?.sceneId ?? null} onClose={() => setTelling(false)} />}
        </div>
    )
}

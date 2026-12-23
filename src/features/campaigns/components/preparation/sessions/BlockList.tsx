"use client"

import { Plus } from "lucide-react"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { Button } from "@/components/ui/opex/button"
import { randomId } from "@/lib/random-id"
import { PREP_BLOCK_LABELS, PREP_LIMITS, type PrepBlockKind } from "../../../session-prep/constants"
import type { PrepBlockDto } from "../../../session-prep/dto"
import { emptyBlock } from "../../../session-prep/types"
import { blocksIn, indexInPlace } from "../../../session-prep/view"
import { BlockCard, BlockEditor, BlockHeading, blockTitle } from "./BlockCard"
import { BLOCK_ICONS } from "./block-icons"
import { useScript } from "./script-context"
import { SortableList } from "./sortable"

/** Os trechos de uma cena, do começo ou do fim da sessão, com os que o mestre está criando ali. */
export function BlockList({ sceneId, blocks, kinds, label, played = false }: { sceneId: string | null; blocks: readonly PrepBlockDto[]; kinds: readonly PrepBlockKind[]; label: string; played?: boolean }) {
    const { dto, editable, actions, drafts, setDraft, show } = useScript()
    const sessionId = dto.session.id
    const all = blocksIn(dto.blocks, sceneId).map((block) => block.id)
    const move = (id: string, to: number) => {
        const block = blocks.find((row) => row.id === id)!
        return actions.block(sessionId, block, { type: "move", sceneId, index: indexInPlace(all, blocks.map((row) => row.id), id, to) })
    }
    const fresh = [...drafts].filter(([id, draft]) => draft.base === null && draft.sessionId === sessionId && draft.sceneId === sceneId && kinds.includes(draft.content.kind) && !dto.blocks.some((block) => block.id === id))
    const paced = [...blocks.map((block) => block.content.kind), ...fresh.map(([, draft]) => draft.content.kind)].includes("pace")
    const add = (kind: PrepBlockKind) => {
        const id = randomId()
        setDraft(id, { sessionId, sceneId, title: PREP_BLOCK_LABELS[kind], content: emptyBlock(kind), base: null, revision: null, picked: [], names: {} })
        show(id)
    }
    return (
        <div className="space-y-3">
            {blocks.length > 0 && (
                <SortableList items={blocks} titleOf={blockTitle} label={label} className="space-y-3" onMove={move}>
                    {(block, index) => <BlockCard key={block.id} block={block} played={played} move={{ index, count: blocks.length, to: (to) => void move(block.id, to) }} />}
                </SortableList>
            )}
            {fresh.map(([id, draft]) => (
                <section key={id} id={`script-${id}`} tabIndex={-1} aria-label={`Novo trecho: ${PREP_BLOCK_LABELS[draft.content.kind]}`} className="scroll-mt-28 space-y-3 rounded-xl border border-primary/50 bg-zinc-950/60 p-3 outline-none">
                    <BlockHeading kind={draft.content.kind} title="" />
                    <BlockEditor id={id} draft={draft} />
                </section>
            ))}
            {editable && !played && all.length + fresh.length < PREP_LIMITS.blocks && (
                <GlassDropdownMenu>
                    <GlassDropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" aria-label={`Adicionar trecho: ${label}`}>
                            <Plus aria-hidden /> Adicionar trecho
                        </Button>
                    </GlassDropdownMenuTrigger>
                    <GlassDropdownMenuContent align="start" collisionPadding={8} className="max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto pointer-coarse:[&_[role=menuitem]]:py-2.5" onCloseAutoFocus={(event) => event.preventDefault()}>
                        {kinds
                            .filter((kind) => kind !== "pace" || !paced)
                            .map((kind) => {
                                const Icon = BLOCK_ICONS[kind]
                                return (
                                    <GlassDropdownMenuItem key={kind} onSelect={() => add(kind)}>
                                        <Icon aria-hidden /> {PREP_BLOCK_LABELS[kind]}
                                    </GlassDropdownMenuItem>
                                )
                            })}
                    </GlassDropdownMenuContent>
                </GlassDropdownMenu>
            )}
        </div>
    )
}

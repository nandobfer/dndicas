"use client"

import { KeyRound, Users } from "lucide-react"
import type { CastMember } from "../../session-prep/view"
import { castFor, cluesOf } from "../../play/view"
import { blockTitle } from "../preparation/sessions/BlockCard"
import { RefBadge } from "../preparation/sessions/BlockText"
import { WindowSection } from "../window"
import { ClueCheck } from "./ShieldBlock"
import { useShield } from "./shield-context"

const link = "min-h-6 rounded text-white/60 underline-offset-2 outline-none hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-11"

/** Quem aparece e o que há para descobrir. O nome abre a ficha; o menu dele coloca o token na mesa. */
export function ShieldCast() {
    const { campaign, script, state, set } = useShield()
    const { here, others } = castFor(script, state.current.sceneId)
    const clues = cluesOf(script.blocks)
    const found = clues.filter((block) => state.clues[block.id]?.found).length
    const open = (sceneId: string) => set({ tab: "scenes", sceneId })
    const people = (members: CastMember[]) => (
        <ul className="space-y-2">
            {members.map((member) => (
                <li key={member.key} className="space-y-0.5 text-sm">
                    <p className="flex flex-wrap items-center gap-1.5">
                        {member.count > 1 && <span className="font-semibold tabular-nums">{member.count}×</span>}
                        <RefBadge name={member.name} value={member.ref} known={{ ...script, campaignId: campaign.id }} />
                    </p>
                    <p className="flex flex-wrap gap-x-3 text-xs">
                        {member.scenes.map((id) => {
                            const at = script.scenes.findIndex((scene) => scene.id === id)
                            return (
                                at >= 0 && (
                                    <button key={id} type="button" className={link} title={script.scenes[at]!.title} onClick={() => open(id)}>
                                        Cena {at + 1}
                                    </button>
                                )
                            )
                        })}
                    </p>
                </li>
            ))}
        </ul>
    )
    return (
        <>
            {here.length > 0 && (
                <WindowSection title="Na cena em jogo" Icon={Users}>
                    {people(here)}
                </WindowSection>
            )}
            <WindowSection title={here.length ? "No resto da sessão" : "Elenco"} Icon={Users}>
                {others.length ? people(others) : <p className="text-sm text-white/60">{here.length ? "Ninguém além de quem está na cena." : "O roteiro não cita ninguém."}</p>}
            </WindowSection>
            <WindowSection title="Pistas" Icon={KeyRound} aside={clues.length > 0 && <span className="text-xs text-white/60">{`${found} de ${clues.length} descobertas`}</span>}>
                {clues.length ? (
                    <ul className="space-y-2">
                        {clues.map((block) => {
                            const at = script.scenes.findIndex((scene) => scene.id === block.sceneId)
                            return (
                                <li key={block.id} className="space-y-1 border-b border-white/10 pb-2 text-sm last:border-0 last:pb-0">
                                    <p className="break-words font-medium text-white">{blockTitle(block)}</p>
                                    {at >= 0 && (
                                        <button type="button" className={`${link} text-xs`} onClick={() => open(script.scenes[at]!.id)}>
                                            Cena {at + 1}: {script.scenes[at]!.title}
                                        </button>
                                    )}
                                    <ClueCheck block={block} />
                                </li>
                            )
                        })}
                    </ul>
                ) : (
                    <p className="text-sm text-white/60">Nenhuma pista no roteiro.</p>
                )}
                <p className="text-xs text-white/50">Marcar uma pista não a mostra aos jogadores.</p>
            </WindowSection>
        </>
    )
}

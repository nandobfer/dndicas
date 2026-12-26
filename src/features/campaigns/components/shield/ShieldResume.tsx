"use client"

import { ArrowRight, History, ListChecks } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { nextScene } from "../../play/rules"
import { sessionEnds } from "../../session-prep/view"
import { JournalBody } from "../journal/JournalBody"
import { shortDate } from "../preparation/materials/materials-ui"
import { WindowSection } from "../window"
import { ShieldBlock } from "./ShieldBlock"
import { playDate } from "../../play/when"
import { useOut } from "./ShieldRoute"
import { useShield } from "./shield-context"

/** Por onde voltar: o que ficou da última partida, o começo do roteiro e a cena que vem agora. */
export function ShieldResume() {
    const { campaign, script, state, play, set } = useShield()
    const { previous, session } = script
    const out = useOut()
    const { start } = sessionEnds(script.blocks)
    const current = script.scenes.find((scene) => scene.id === state.current.sceneId)
    const next = current ? undefined : script.scenes.find((scene) => scene.id === nextScene(state, script.scenes.map(({ id }) => id), out))
    const target = current ?? next
    const known = { campaignId: campaign.id, mentions: script.entries, images: script.images, catalogImages: script.catalogImages }
    return (
        <>
            {target && (
                <WindowSection title={current ? "Em jogo" : play && state.current.revision > 0 ? "Próxima cena" : "Primeira cena"} Icon={ListChecks}>
                    <Button variant="outline" className="h-auto w-full justify-between whitespace-normal py-2 text-left" onClick={() => set({ tab: "scenes", sceneId: target.id })}>
                        <span className="min-w-0 break-words">{target.title}</span>
                        <ArrowRight aria-hidden />
                    </Button>
                </WindowSection>
            )}
            {previous && (
                <WindowSection title="Da última partida" Icon={History} aside={<span className="text-xs text-white/60">{playDate(previous.startedAt, previous.when, (at) => shortDate(new Date(at).toISOString()))}</span>}>
                    <p className="break-words text-sm font-medium text-white">{previous.title}</p>
                    {previous.facts.length > 0 && (
                        <ul aria-label="Fatos registrados" className="space-y-1.5 text-sm text-white/80">
                            {previous.facts.map((fact, i) => (
                                <li key={i} className="border-l-2 border-white/15 pl-3">
                                    <JournalBody {...known}>{fact}</JournalBody>
                                </li>
                            ))}
                        </ul>
                    )}
                    {previous.postponed.length > 0 && (
                        <div className="space-y-1 text-sm">
                            <h4 className="text-xs font-semibold text-white/60">Cenas adiadas</h4>
                            <ul className="list-disc pl-5 text-white/80">
                                {previous.postponed.map((title, i) => (
                                    <li key={i} className="break-words">
                                        {title}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {!previous.facts.length && !previous.postponed.length && <p className="text-sm text-white/60">Nada foi registrado nela.</p>}
                </WindowSection>
            )}
            {session.summary && (
                <div className="text-sm text-white/80">
                    <JournalBody {...known}>{session.summary}</JournalBody>
                </div>
            )}
            {start.map((block) => (
                <ShieldBlock key={block.id} block={block} />
            ))}
            {!target && !previous && !session.summary && !start.length && <p className="text-sm text-white/60">O roteiro não tem retomada. Use a aba Registro para anotar por onde o grupo começa.</p>}
        </>
    )
}

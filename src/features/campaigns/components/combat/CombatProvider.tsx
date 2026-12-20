import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createPortal } from "react-dom"
import { Files, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { SheetRollContext, SheetRoll } from "@/features/campaign-shared/components/sheet-roll"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { randomId } from "@/lib/random-id"
import type { ActorView, Choice, Linked, Change } from "../../combat/schema"
import { abilities } from "../../combat/rolls"
import type { Action } from "../../table/editor/commands"
import type { Campaign } from "../../types"
import { DiceContext } from "../../hooks/useCampaignDice"
import { useCampaignCombat } from "../../hooks/useCampaignCombat"
import { PreparationWindow } from "../table/PreparationWindow"
import { CampaignNpcs } from "../preparation/CampaignNpcs"
import { CampaignSheetEditor } from "../preparation/CampaignSheetEditor"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { CombatPanel } from "./CombatPanel"
import { CombatantStateEditor, Summary } from "./CombatantStateEditor"

const Menu = createContext<(id: string) => Action[]>(() => [])
export const useCombatMenu = () => useContext(Menu)
export function CombatProvider({ campaign, children }: { campaign: Campaign; children: ReactNode }) {
    const { snapshot: view, suspended, send, busy } = useCampaignCombat(),
        dice = useContext(DiceContext),
        client = useQueryClient()
    const [panel, show] = useState<"fight" | "sheets" | "prepare">(),
        [key, select] = useState<string>(),
        [mode, setMode] = useState<Linked["mode"]>("normal")
    const [queue, batch] = useState<{ encounter: string; keys: string[] }>(),
        [adjust, expand] = useState(false)
    const current = key && view?.actors.find((a) => a.key === key),
        owner = campaign.me.role === "owner"
    const open = (a: ActorView) => {
        if (current && current !== a) {
            toast.info("Feche a ficha atual antes de abrir outra.")
            return
        }
        select(a.key)
    }
    const launch = (a: ActorView, choice: Choice, how = mode) => {
        if (!dice?.enabled || !a.public || !a.key || !a.revision) return
        dice.sheet({
            ...choice,
            operation: randomId(),
            key: a.key,
            revision: a.revision,
            mode: choice.roll === "damage" ? "normal" : how,
            encounter: choice.roll === "initiative" && a.initiative === null ? view?.encounter : undefined,
        })
    }
    useEffect(() => {
        if (!queue) return
        if (!view || view.status === "ended" || view.encounter !== queue.encounter) {
            batch(undefined)
            return
        }
        if (suspended || busy || !dice?.enabled) return
        const [next, ...keys] = queue.keys
        const actor = view.actors.find((a) => a.key === next && a.initiative === null)
        batch(keys.length ? { encounter: queue.encounter, keys } : undefined)
        if (actor) launch(actor, { roll: "initiative" }, "normal")
    }, [queue, dice?.enabled, view, suspended, busy])
    useEffect(() => {
        if (key && !current && !suspended) {
            select(undefined)
            expand(false)
            client.removeQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "npcs"] })
        }
    }, [key, current, suspended, client, campaign.me.userId, campaign.id])
    const npcRevision = current && current.kind === "npc" ? current.revision : undefined
    useEffect(() => {
        if (npcRevision) void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "npcs"] })
    }, [client, campaign.id, campaign.me.userId, npcRevision])
    function menu(id: string) {
        const a = view?.actors.find((x) => x.tokens.includes(id)),
            items: Action[] = []
        if (suspended || !a) return items
        if (a.key) {
            const run = () => open(a)
            items.push({ label: a.kind === "character" ? "Abrir ficha" : "Abrir NPC", run })
            const edit = () => {
                expand(true)
                run()
            }
            if (a.edit) items.push({ label: "Ajustar PV", run: edit }, { label: "Condições e concentração", run: edit })
            if (owner && view?.status !== "ended")
                items.push({
                    label: a.initiative === undefined ? "Adicionar ao combate" : "Remover do combate",
                    run: () => {
                        void send({ action: a.initiative === undefined ? "add" : "remove", key: a.key! })
                    },
                })
        }
        return items
    }
    const change = (c: Change, revision?: number) =>
        send({ action: "state", key: key!, change: c }, revision ?? (current ? current.revision : undefined))
    const toolbar = current && (
        <div className="space-y-2 p-2">
            {current.hp && (
                <strong>
                    {current.hp.current}/{current.hp.max} PV
                </strong>
            )}
            <Summary row={current} />
            {current.edit && (
                <fieldset disabled={busy}>
                    <CombatantStateEditor expanded={adjust} row={current} apply={change} />
                </fieldset>
            )}
            {current.public ? (
                <div className="flex flex-wrap items-center gap-1">
                    {(["normal", "advantage", "disadvantage"] as const).map((m, i) => (
                        <Button
                            size="sm"
                            key={m}
                            aria-pressed={m === mode}
                            variant={m === mode ? "default" : "ghost"}
                            onClick={() => setMode(m)}
                        >
                            {["Normal", "Vantagem", "Desvantagem"][i]}
                        </Button>
                    ))}
                    Iniciativa <SheetRoll label="iniciativa" roll="initiative" />
                </div>
            ) : (
                <p>Sem token público. A iniciativa pode ser informada pelo mestre.</p>
            )}
            {current.public && current.kind === "npc" && (
                <details>
                    <summary>Salvaguardas e perícias</summary>
                    <div className="flex flex-wrap gap-2 text-xs">
                        {Object.entries(abilities).map(([choice, name]) => (
                            <span key={choice}>
                                {name}
                                <SheetRoll label={`salvaguarda de ${name}`} choice={choice} roll="save" />
                            </span>
                        ))}
                        {Object.keys(SKILL_ATTRIBUTE_MAP).map((choice) => (
                            <span key={choice}>
                                {choice}
                                <SheetRoll label={choice} choice={choice} roll="skill" />
                            </span>
                        ))}
                    </div>
                </details>
            )}
            {dice?.error && <p role="alert">{dice.error}</p>}
        </div>
    )
    return (
        <Menu.Provider value={menu}>
            {children}
            {view && dice && (
                <>
                    {createPortal(
                        <div hidden={suspended} className="flex gap-1 rounded-xl bg-slate-950/85 p-1">
                            <Button size="sm" variant="ghost" onClick={() => show("sheets")}>
                                <Files /> Fichas
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => show("fight")}>
                                <Swords /> Combate{view.round > 0 && ` · ${view.round}`}
                            </Button>
                        </div>,
                        document.getElementById("campaign-combat-controls") ?? document.body,
                    )}
                    {panel && (
                        <PreparationWindow
                            key={panel}
                            hidden={suspended}
                            title={panel === "fight" ? "Combate" : panel === "prepare" ? "Preparação" : "Fichas"}
                            close={() => show(undefined)}
                        >
                            {panel === "prepare" ? (
                                <CampaignPreparation campaign={campaign} paused={busy} />
                            ) : (
                                <CombatPanel
                                    campaign={campaign}
                                    view={view}
                                    sheets={panel === "sheets"}
                                    send={send}
                                    open={open}
                                    disabled={busy}
                                    rollsDisabled={!dice.enabled || !!queue}
                                    prepare={() => show("prepare")}
                                    roll={(rows) => {
                                        if (rows.length === 1) launch(rows[0], { roll: "initiative" }, "normal")
                                        else batch({ encounter: view.encounter, keys: rows.map((a) => a.key!) })
                                    }}
                                />
                            )}
                        </PreparationWindow>
                    )}
                    {current && (
                        <PreparationWindow
                            editor
                            hidden={suspended}
                            key={current.id}
                            title={current.name}
                            close={() => {
                                select(undefined)
                                expand(false)
                            }}
                        >
                            <SheetRollContext.Provider value={current.public && dice.enabled && !queue && !suspended ? (choice) => launch(current, choice) : null}>
                                {current.kind === "character" ? (
                                    <CampaignSheetEditor
                                        campaign={campaign}
                                        card={{ _id: current.id.split(":")[1], name: current.name, revision: current.revision! }}
                                        apply={change}
                                        toolbar={toolbar}
                                        hpBusy={busy}
                                        close={() => {
                                            select(undefined)
                                            expand(false)
                                        }}
                                    />
                                ) : (
                                    <>
                                        {toolbar}
                                        <CampaignNpcs campaign={campaign} only={current.id.split(":")[1]} paused={busy} apply={change} />
                                    </>
                                )}
                            </SheetRollContext.Provider>
                        </PreparationWindow>
                    )}
                </>
            )}
        </Menu.Provider>
    )
}

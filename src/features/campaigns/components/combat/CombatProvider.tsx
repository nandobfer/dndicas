import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createPortal } from "react-dom"
import { AnimatePresence } from "framer-motion"
import { ChevronDown, ChevronsDown, ChevronsUp, ClipboardCheck, Dices, Files, Minus, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ArmorClassBadge, HpSummary } from "@/features/campaign-shared/components/initiative"
import { SheetRollContext, SheetRollSuffix, SheetRoll } from "@/features/campaign-shared/components/sheet-roll"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { randomId } from "@/lib/random-id"
import type { ActorView, Choice, Linked, Change } from "../../combat/schema"
import { onOpenCombat } from "../../combat/open-combat"
import { abilities } from "../../combat/rolls"
import type { Action } from "../../table/editor/commands"
import type { Campaign } from "../../types"
import { DiceContext } from "../../hooks/useCampaignDice"
import { useTableLayout } from "../../hooks/useTableLayout"
import { closeDock, isWindow, offerDock, showDock, useDock } from "../../table/dock"
import { useCampaignCombat } from "../../hooks/useCampaignCombat"
import { campaignEncountersKey } from "../../hooks/useCampaignEncounters"
import { ChecksContext } from "../../hooks/useCampaignChecks"
import { CheckPanel, pendingTargets } from "../checks/CheckPanel"
import { RollDestination } from "../dice/RollDestination"
import { IconOptions, WindowError, WindowSection, type IconOption } from "../window"
import { PreparationWindow } from "../table/PreparationWindow"
import { CampaignNpcs } from "../preparation/CampaignNpcs"
import { CampaignSheetEditor } from "../preparation/CampaignSheetEditor"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { CombatPanel } from "./CombatPanel"
import { CombatantStateEditor, Summary } from "./CombatantStateEditor"

const modes: IconOption<Linked["mode"]>[] = [
    { value: "normal", label: "Normal", Icon: Minus },
    { value: "advantage", label: "Vantagem", Icon: ChevronsUp },
    { value: "disadvantage", label: "Desvantagem", Icon: ChevronsDown },
]
const RollChip = ({ name, children }: { name: string; children: ReactNode }) => (
    <span className="flex min-w-0 items-center justify-between gap-1 rounded-lg border border-white/10 bg-black/20 py-1 pl-2 pr-1">
        <span className="min-w-0 truncate" title={name}>
            {name}
        </span>
        {children}
    </span>
)
const Menu = createContext<(id: string) => Action[]>(() => [])
export const useCombatMenu = () => useContext(Menu)
export function CombatProvider({ campaign, children }: { campaign: Campaign; children: ReactNode }) {
    const { snapshot: view, suspended, send, busy } = useCampaignCombat(),
        dice = useContext(DiceContext),
        checks = useContext(ChecksContext),
        client = useQueryClient()
    const { compact } = useTableLayout(),
        docked = useDock().panel
    const [local, setLocal] = useState<"prepare" | "checks">(),
        [key, select] = useState<string>(),
        [mode, setMode] = useState<Linked["mode"]>("normal"),
        [attention, call] = useState(0)
    const [queue, batch] = useState<{ encounter: string; keys: string[] }>(),
        [adjust, expand] = useState(false)
    // Fichas e Combate também abrem pelo dock da tela pequena, então o estado delas fica com ele.
    const panel = isWindow(docked) ? docked : local
    function show(next?: "fight" | "sheets" | "prepare" | "checks") {
        setLocal(isWindow(next) ? undefined : next)
        if (isWindow(next)) showDock(next)
        else showDock()
        // Pedida de novo, a janela que já está aberta volta à frente, mesmo minimizada.
        if (next) call((count) => count + 1)
    }
    const available = !!view && !!dice && !suspended,
        round = view?.round ? String(view.round) : ""
    useEffect(() => {
        if (!available) return
        const withdraw = [offerDock("sheets"), offerDock("fight", round)]
        return () => withdraw.forEach((undo) => undo())
    }, [available, round])
    useEffect(() => () => closeDock("sheets", "fight"), [])
    const fight = useRef(() => {})
    useEffect(() => {
        fight.current = () => show("fight")
    })
    useEffect(() => (available ? onOpenCombat(campaign.id, () => fight.current()) : undefined), [available, campaign.id])
    const current = key && view?.actors.find((a) => a.key === key),
        owner = campaign.me.role === "owner"
    const open = (a: ActorView) => {
        if (current && current !== a) {
            toast.info("Feche a ficha atual antes de abrir outra.")
            return
        }
        select(a.key)
        // Em tela pequena a ficha ocupa a mesa: a lista de onde ela veio sai de trás.
        if (compact) show(undefined)
    }
    // Sem token público, a criatura só pode ser rolada pelo mestre em segredo. O servidor confere de novo.
    const rollable = (a: ActorView) => a.public || (owner && dice?.to.visibility === "secret")
    const entersOrder = (a: ActorView, choice: Choice) => a.public && choice.roll === "initiative" && a.initiative === null
    const suffix = (a: ActorView, choice: Choice) =>
        entersOrder(a, choice) ? (dice?.destination.suffix ? " · pública, entra na ordem" : "") : (dice?.destination.suffix ?? "")
    const launch = (a: ActorView, choice: Choice, how = mode) => {
        if (!dice?.enabled || !rollable(a) || !a.key || !a.revision) return
        dice.sheet({
            ...choice,
            operation: randomId(),
            key: a.key,
            revision: a.revision,
            mode: choice.roll === "damage" ? "normal" : how,
            encounter: entersOrder(a, choice) ? view?.encounter : undefined,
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
    // As parcelas do teste pendente vêm da ficha: atualize-as quando ela mudar.
    const sheets = owner ? "" : (view?.actors ?? []).map((a) => (a.kind === "character" && a.key ? `${a.key}:${a.revision}` : "")).join()
    useEffect(() => {
        if (sheets && checks && pendingTargets(checks.items)) checks.refresh()
    }, [sheets]) // eslint-disable-line react-hooks/exhaustive-deps
    // O Escudo lembra o reforço pela rodada e sabe se o encontro ainda está em luta.
    const moment = owner && view ? [view.encounter, view.status, view.round].join() : ""
    useEffect(() => {
        if (moment) void client.invalidateQueries({ queryKey: campaignEncountersKey(campaign.me.userId, campaign.id) })
    }, [moment, client, campaign.me.userId, campaign.id])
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
            const combat: Action[] = a.edit ? [{ label: "Ajustar PV", run: edit }, { label: "Condições e concentração", run: edit }] : []
            if (owner && view?.status !== "ended")
                combat.push({
                    label: a.initiative === undefined ? "Adicionar ao combate" : "Remover do combate",
                    run: () => {
                        void send({ action: a.initiative === undefined ? "add" : "remove", key: a.key! })
                    },
                })
            if (combat.length) items.push({ label: "Combate", children: combat })
        }
        return items
    }
    const change = (c: Change, revision?: number) =>
        send({ action: "state", key: key!, change: c }, revision ?? (current ? current.revision : undefined))
    const toolbar = current && (
        <div className="@container space-y-3 p-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {current.hp && <HpSummary {...current.hp} testId={`pv-aberta-${current.id}`} />}
                {current.ca != null && <ArmorClassBadge value={current.ca} />}
                <Summary row={current} />
            </div>
            {current.edit && <CombatantStateEditor expanded={adjust} row={current} apply={change} busy={busy} />}
            <WindowSection title="Rolagens" Icon={Dices}>
                {rollable(current) ? (
                    <>
                        {dice && <RollDestination d={dice} />}
                        <IconOptions label="Vantagem nas rolagens" value={mode} onChange={setMode} options={modes} />
                        <p className="flex items-center gap-2 text-xs">
                            Iniciativa <SheetRoll label="iniciativa" roll="initiative" />
                        </p>
                        {current.kind === "npc" && (
                            <details className="group/rolls text-xs">
                                <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                                    <span className="mr-auto">Salvaguardas e perícias</span>
                                    <ChevronDown className="size-4 transition-transform group-open/rolls:rotate-180 motion-reduce:transition-none" aria-hidden />
                                </summary>
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-1.5 pt-2">
                                    {Object.entries(abilities).map(([choice, name]) => (
                                        <RollChip key={choice} name={`Salv. ${name}`}>
                                            <SheetRoll label={`salvaguarda de ${name}`} choice={choice} roll="save" />
                                        </RollChip>
                                    ))}
                                    {Object.keys(SKILL_ATTRIBUTE_MAP).map((choice) => (
                                        <RollChip key={choice} name={choice}>
                                            <SheetRoll label={choice} choice={choice} roll="skill" />
                                        </RollChip>
                                    ))}
                                </div>
                            </details>
                        )}
                    </>
                ) : (
                    <>
                        {dice && <RollDestination d={dice} />}
                        <p className="text-xs text-muted-foreground">
                            Sem token público. A iniciativa pode ser informada pelo mestre.{owner && " Para rolar por esta ficha, escolha Secreta."}
                        </p>
                    </>
                )}
                <WindowError>{dice?.error}</WindowError>
            </WindowSection>
        </div>
    )
    return (
        <Menu.Provider value={menu}>
            {children}
            {view && dice && (
                <>
                    {createPortal(
                        <div hidden={suspended} className="flex gap-1 rounded-xl bg-slate-950/85 p-1 empty:hidden">
                            {!compact && (
                                <>
                                    <Button size="sm" variant="ghost" onClick={() => show("sheets")}>
                                        <Files /> Fichas
                                    </Button>
                                    <Button size="sm" variant="ghost" onClick={() => show("fight")}>
                                        <Swords /> Combate{view.round > 0 && ` · ${view.round}`}
                                    </Button>
                                </>
                            )}
                            {owner && checks && (
                                <Button size="sm" variant="ghost" onClick={() => show("checks")}>
                                    <ClipboardCheck /> Testes{pendingTargets(checks.items) > 0 && ` · ${pendingTargets(checks.items)}`}
                                </Button>
                            )}
                        </div>,
                        document.getElementById("campaign-combat-controls") ?? document.body,
                    )}
                    <AnimatePresence>
                    {panel && (
                        <PreparationWindow
                            key={panel}
                            size={panel === "prepare" ? "preparation" : "panel"}
                            hidden={suspended}
                            attention={attention}
                            title={{ fight: "Combate", prepare: "Preparação", sheets: "Fichas", checks: "Testes" }[panel]}
                            close={() => show(undefined)}
                        >
                            {panel === "prepare" ? (
                                <CampaignPreparation campaign={campaign} paused={busy} />
                            ) : panel === "checks" ? (
                                checks && <CheckPanel campaign={campaign} checks={checks} actors={view.actors} />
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
                                    rollable={rollable}
                                    suffix={(a) => suffix(a, { roll: "initiative" })}
                                    roll={(rows) => {
                                        if (rows.length === 1) launch(rows[0], { roll: "initiative" }, "normal")
                                        else batch({ encounter: view.encounter, keys: rows.map((a) => a.key!) })
                                    }}
                                />
                            )}
                        </PreparationWindow>
                    )}
                    </AnimatePresence>
                    {/* A ficha que deixou de ser visível sai na hora, sem animação. */}
                    {(!key || current) && (
                    <AnimatePresence>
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
                            <SheetRollContext.Provider value={rollable(current) && dice.enabled && !queue && !suspended ? (choice) => launch(current, choice) : null}>
                                <SheetRollSuffix.Provider value={(choice) => suffix(current, choice)}>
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
                                </SheetRollSuffix.Provider>
                            </SheetRollContext.Provider>
                        </PreparationWindow>
                    )}
                    </AnimatePresence>
                    )}
                </>
            )}
        </Menu.Provider>
    )
}

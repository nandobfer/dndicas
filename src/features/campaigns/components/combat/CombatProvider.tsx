import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createPortal } from "react-dom"
import { AnimatePresence } from "framer-motion"
import { ChevronDown, ChevronsDown, ChevronsUp, ClipboardCheck, Dices, Files, Minus, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ArmorClassBadge, HpSummary } from "@/features/campaign-shared/components/initiative"
import { SheetRollContext, SheetRollSet, SheetRollSuffix, SheetRoll } from "@/features/campaign-shared/components/sheet-roll"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { focusDetached, isDetached } from "@/features/desktop/windows/coordinator"
import { useRestoredWindows } from "@/features/desktop/windows/useDetachable"
import { randomId } from "@/lib/random-id"
import type { ActorView, Choice, Linked, Change } from "../../combat/schema"
import { onOpenCombat } from "../../combat/open-combat"
import { abilities } from "../../combat/rolls"
import type { Action } from "../../table/editor/commands"
import { useHeaderAlert } from "../../table/header-alerts"
import type { Campaign } from "../../types"
import { DiceContext } from "../../hooks/useCampaignDice"
import { useTableLayout } from "../../hooks/useTableLayout"
import { closeDock, isWindow, offerDock, showDock, useDock } from "../../table/dock"
import { useCampaignCombat } from "../../hooks/useCampaignCombat"
import { campaignEncountersKey } from "../../hooks/useCampaignEncounters"
import { ChecksContext } from "../../hooks/useCampaignChecks"
import { CheckPanel, checkCandidates, pendingTargets, type CheckPreset } from "../checks/CheckPanel"
import { RollDestination } from "../dice/RollDestination"
import { IconOptions, WindowError, WindowSection, type IconOption } from "../window"
import { PreparationWindow } from "../table/PreparationWindow"
import { CampaignNpcs } from "../preparation/CampaignNpcs"
import { CampaignPreparation } from "../preparation/CampaignPreparation"
import { CharacterSheetWindow } from "./CharacterSheetWindow"
import { CombatPanel } from "./CombatPanel"
import { CombatSheets, SheetKeysContext, SheetsHostContext, type OpenedSheet } from "./CombatSheets"
import { CombatantStateEditor, Summary } from "./CombatantStateEditor"

const modes: IconOption<Linked["mode"]>[] = [
    { value: "normal", label: "Normal", Icon: Minus },
    { value: "advantage", label: "Vantagem", Icon: ChevronsUp },
    { value: "disadvantage", label: "Desvantagem", Icon: ChevronsDown },
]
const free = { waiting: false },
    held = { waiting: true }
const RollChip = ({ name, children }: { name: string; children: ReactNode }) => (
    <span className="flex min-w-0 items-center justify-between gap-1 rounded-lg border border-white/10 bg-black/20 py-1 pl-2 pr-1">
        <span className="min-w-0 truncate" title={name}>
            {name}
        </span>
        {children}
    </span>
)
const sheetKey = (a: ActorView) => `sheet:${a.id}`
/** Ações de um token. `front` é o token sob o ponteiro, quando não é o próprio: rolagem, pedidos e PV valem para ele e dizem o nome. */
const Menu = createContext<(id: string, front?: { id: string; name: string }) => Action[]>(() => [])
export const useCombatMenu = () => useContext(Menu)
/** Ajuste rápido de PV aberto no menu de um token. Quem desenha é a mesa, que conhece a posição dele. */
export type HpAdjusting = {
    target?: { token: string; actor: ActorView }
    /** Outra alteração espera confirmação: nada é enviado agora. */
    busy: boolean
    apply: (change: Change) => void
    close: () => void
}
export const HpAdjust = createContext<HpAdjusting | null>(null)
type Props = { campaign: Campaign; children: ReactNode }
/** As fichas ficam no hospedeiro da mesa. Sem ele, o combate traz o próprio. */
export function CombatProvider(props: Props) {
    if (useContext(SheetsHostContext)) return <Combat {...props} />
    return (
        <CombatSheets>
            <Combat {...props} />
        </CombatSheets>
    )
}
function Combat({ campaign, children }: Props) {
    const host = useContext(SheetsHostContext)!,
        keys = useContext(SheetKeysContext),
        { setKeys } = host
    const { snapshot: view, suspended, send, busy } = useCampaignCombat(),
        dice = useContext(DiceContext),
        checks = useContext(ChecksContext),
        client = useQueryClient()
    const { compact } = useTableLayout(),
        docked = useDock().panel
    const [local, setLocal] = useState<"prepare" | "checks">(),
        [mode, setMode] = useState<Linked["mode"]>("normal"),
        [attention, call] = useState(0)
    const [queue, batch] = useState<{ encounter: string; keys: string[] }>(),
        [adjust, expand] = useState<string>(),
        [quick, adjustHp] = useState<{ token: string; key: string }>(),
        [preset, choose] = useState<CheckPreset>()
    // Fichas e Combate também abrem pelo dock da tela pequena, então o estado delas fica com ele.
    const panel = isWindow(docked) ? docked : local
    const turns = useRef(0)
    function show(next?: "fight" | "sheets" | "prepare" | "checks", character?: string) {
        // Fechar a janela ou abri-la por outro caminho descarta o personagem escolhido no mapa.
        choose(character ? { id: character, turn: ++turns.current } : undefined)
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
    const opened = keys.flatMap((key) => view?.actors.find((a) => a.key === key) ?? []),
        owner = campaign.me.role === "owner",
        pending = available && owner && checks ? pendingTargets(checks.items) : 0
    useHeaderAlert("checks", pending > 0 && `Testes pendentes: ${pending}`)
    const addSheet = (a: ActorView) => setKeys((open) => (open.includes(a.key!) ? open : [...open, a.key!]))
    const open = (a: ActorView) => {
        if (focusDetached(sheetKey(a))) return
        // As destacadas têm janela própria: só a que está na mesa impede outra.
        if (opened.some((other) => other !== a && !isDetached(sheetKey(other)))) {
            toast.info("Feche a ficha atual antes de abrir outra.")
            return
        }
        addSheet(a)
        // Em tela pequena a ficha ocupa a mesa: a lista de onde ela veio sai de trás.
        if (compact) show(undefined)
    }
    // Sem token público, a criatura só pode ser rolada pelo mestre em segredo. O servidor confere de novo.
    const rollable = (a: ActorView) => a.public || (owner && dice?.to.visibility === "secret")
    const entersOrder = (a: ActorView, choice: Choice) => a.public && choice.roll === "initiative" && a.initiative === null
    const suffix = (a: ActorView, choice: Choice) =>
        entersOrder(a, choice) ? (dice?.destination.suffix ? " · pública, entra na ordem" : "") : (dice?.destination.suffix ?? "")
    const launch = (a: ActorView, choice: Choice, how: Linked["mode"]) => {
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
        if (!view || opened.length === keys.length || suspended) return
        setKeys(opened.map((a) => a.key!))
        expand(undefined)
        const npcs = { queryKey: ["campaigns", campaign.me.userId, campaign.id, "npcs"] }
        // Outra ficha de NPC aberta ainda usa a lista: ela é lida de novo em vez de sumir.
        if (opened.some((a) => a.kind === "npc")) void client.invalidateQueries(npcs)
        else client.removeQueries(npcs)
    }, [view, keys, opened, suspended, setKeys, client, campaign.me.userId, campaign.id])
    useRestoredWindows("sheet", available, (wanted) => {
        const actor = view?.actors.find((a) => a.key && sheetKey(a) === wanted)
        if (actor) addSheet(actor)
        return Boolean(actor)
    })
    // As parcelas do teste pendente vêm da ficha: atualize-as quando ela mudar.
    const sheets = owner ? "" : (view?.actors ?? []).map((a) => (a.kind === "character" && a.key ? `${a.key}:${a.revision}` : "")).join()
    useEffect(() => {
        if (sheets && checks && pendingTargets(checks.items)) checks.refresh()
    }, [sheets]) // eslint-disable-line react-hooks/exhaustive-deps
    // A sala avisa cada pedido de iniciativa que a luta encerra. Esta consulta cobre um aviso perdido, quando a ordem visível muda.
    const order = view ? [view.encounter, ...view.actors.flatMap((a) => (a.initiative === undefined ? [] : `${a.id}:${a.initiative}`)).sort()].join() : ""
    useEffect(() => {
        if (order && checks?.items.some((c) => c.kind === "initiative" && c.targets.some((t) => t.status === "pending"))) checks.refresh()
    }, [order]) // eslint-disable-line react-hooks/exhaustive-deps
    const wounded = quick && !suspended ? view?.actors.find((a) => a.key === quick.key && a.edit && a.hp && a.tokens.includes(quick.token)) : undefined
    // Sem alvo válido, o ajuste termina: se a permissão ou o token voltar, ele não reabre sozinho.
    if (quick && !wounded) adjustHp(undefined)
    // O Escudo lembra o reforço pela rodada, sabe se o encontro ainda está em luta e estima o tempo por quem está na iniciativa.
    const moment = owner && view ? [view.encounter, view.status, view.round, ...view.actors.flatMap((a) => (a.initiative === undefined ? [] : (a.key ?? []))).sort()].join() : ""
    useEffect(() => {
        if (moment) void client.invalidateQueries({ queryKey: campaignEncountersKey(campaign.me.userId, campaign.id) })
    }, [moment, client, campaign.me.userId, campaign.id])
    const npcRevision = opened.flatMap((a) => (a.kind === "npc" ? `${a.key}:${a.revision}` : [])).join()
    useEffect(() => {
        if (npcRevision) void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "npcs"] })
    }, [client, campaign.id, campaign.me.userId, npcRevision])
    const cannotRoll = !dice?.enabled || !!queue ? "Aguarde a mesa confirmar a rolagem anterior" : undefined
    /** Rola na hora, como no painel de Combate. O apoio diz quem vê e se o total entra na ordem. */
    function rollAction(a: ActorView): Action {
        const label = "Rolar iniciativa"
        if (!rollable(a)) return { label, reason: owner ? "Sem token público. Para rolar, escolha Secreta no rolador" : "Sem token público" }
        if (cannotRoll) return { label, reason: cannotRoll }
        const enters = entersOrder(a, { roll: "initiative" }),
            to = dice?.destination.suffix.trim() ?? ""
        const effect = enters
            ? to
                ? "Pública, entra na ordem"
                : "Entra na ordem"
            : [to && to[0].toUpperCase() + to.slice(1), a.initiative == null ? "Só no histórico, fora da ordem" : "Só no histórico: já tem iniciativa"].filter(Boolean).join(". ")
        return { label, hint: effect, run: () => launch(a, { roll: "initiative" }, "normal") }
    }
    function askAction(a: ActorView, character: string): Action {
        const asked = checks?.items.some((c) => c.kind === "initiative" && c.targets.some((t) => t.status === "pending" && t.characterId === character))
        const reason = !checks?.live
            ? "Aguarde a conexão com a mesa"
            : view?.status === "ended" || a.initiative === undefined
              ? "Adicione ao combate primeiro"
              : a.initiative !== null
                ? "Já tem iniciativa"
                : !a.public
                  ? "Sem token público"
                  : asked
                    ? "Iniciativa já solicitada"
                    : undefined
        if (reason) return { label: "Solicitar iniciativa", reason }
        return {
            label: "Solicitar iniciativa",
            run: () => void checks!.initiative(character, view!.encounter).then((sent) => sent && toast.success(`Iniciativa solicitada a ${a.name}.`)),
        }
    }
    const actorOf = (token: string) => (suspended ? undefined : view?.actors.find((x) => x.tokens.includes(token)))
    /** Rolar e solicitar iniciativa, solicitar teste e ajustar PV. */
    function quickActions(id: string): Action[] {
        const a = actorOf(id)
        if (!a?.key) return []
        const items = [rollAction(a)],
            candidate = owner && checks ? checkCandidates(campaign, [a])[0] : undefined
        if (candidate) items.push(askAction(a, candidate.id), { label: "Solicitar teste", run: () => show("checks", candidate.id) })
        if (a.edit) items.push({ label: "Ajustar PV", ...(a.hp ? { run: () => adjustHp({ token: id, key: a.key! }) } : { reason: "Defina os PV na ficha" }) })
        return items
    }
    function menu(id: string, front?: { id: string; name: string }) {
        const a = actorOf(id),
            items: Action[] = [],
            direct = front ? quickActions(front.id).map((action) => ({ ...action, label: `${action.label} · ${front.name}`, affects: [front.id] })) : quickActions(id)
        if (!a?.key) return direct
        const run = () => open(a)
        items.push({ label: a.kind === "character" ? "Abrir ficha" : "Abrir NPC", run }, ...direct)
        const edit = () => {
            expand(a.key)
            run()
        }
        const combat: Action[] = a.edit ? [{ label: "Condições e concentração", run: edit }] : []
        if (owner && view?.status !== "ended")
            combat.push({
                label: a.initiative === undefined ? "Adicionar ao combate" : "Remover do combate",
                run: () => {
                    void send({ action: a.initiative === undefined ? "add" : "remove", key: a.key! })
                },
            })
        if (combat.length) items.push({ label: "Combate", children: combat })
        return items
    }
    const changeOf = (a: ActorView) => (c: Change, revision?: number) => send({ action: "state", key: a.key!, change: c }, revision ?? a.revision)
    const hpAdjust: HpAdjusting = {
        target: quick && wounded && { token: quick.token, actor: wounded },
        busy,
        apply: (change) => void (wounded && send({ action: "state", key: wounded.key!, change }, wounded.revision)),
        close: () => adjustHp(undefined),
    }
    const leave = (a: ActorView) => {
        setKeys((open) => open.filter((key) => key !== a.key))
        expand((key) => (key === a.key ? undefined : key))
    }
    const rollTarget = (current: ActorView) => (
        <>
            {dice && <RollDestination d={dice} />}
            {!rollable(current) && (
                <p className="text-xs text-muted-foreground">
                    Sem token público. A iniciativa pode ser informada pelo mestre.{owner && " Para rolar por esta ficha, escolha Secreta."}
                </p>
            )}
        </>
    )
    const rollError = <WindowError>{dice?.error}</WindowError>
    /** Na ficha de personagem, os dados continuam à vista enquanto a mesa confirma: sumir tiraria o conjunto debaixo do ponteiro. */
    const rollWaiting = !!dice?.waiting || !!queue
    const canRoll = (current: ActorView) =>
        rollable(current) && !suspended && (current.kind === "character" ? dice?.enabled || dice?.waiting : dice?.enabled && !queue)
    const toolbarOf = (current: ActorView) => (
        <div className="@container space-y-3 p-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {current.hp && <HpSummary {...current.hp} testId={`pv-aberta-${current.id}`} />}
                {current.ca != null && <ArmorClassBadge value={current.ca} />}
                <Summary row={current} />
            </div>
            {current.edit && <CombatantStateEditor expanded={adjust === current.key} row={current} apply={changeOf(current)} busy={busy} />}
            {current.kind === "character" ? (
                <div className="space-y-2">
                    {rollTarget(current)}
                    {rollError}
                </div>
            ) : (
                <WindowSection title="Rolagens" Icon={Dices}>
                    {rollTarget(current)}
                    {rollable(current) && (
                        <>
                            <IconOptions label="Vantagem nas rolagens" value={mode} onChange={setMode} options={modes} />
                            <p className="flex items-center gap-2 text-xs">
                                Iniciativa <SheetRoll label="iniciativa" roll="initiative" />
                            </p>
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
                        </>
                    )}
                    {rollError}
                </WindowSection>
            )}
        </div>
    )
    const sheetOf = (current: ActorView): OpenedSheet => ({
        id: current.id,
        window: sheetKey(current),
        close: () => leave(current),
        render: (close, waiting) => (
            <SheetRollContext.Provider value={!waiting && canRoll(current) ? (choice, how = current.kind === "npc" ? mode : "normal") => launch(current, choice, how) : null}>
                <SheetRollSuffix.Provider value={(choice) => suffix(current, choice)}>
                    {current.kind === "character" ? (
                        <SheetRollSet.Provider value={rollWaiting ? held : free}>
                            <CharacterSheetWindow
                                detach={{ kind: "sheet", key: sheetKey(current) }}
                                hidden={suspended || waiting}
                                campaign={campaign}
                                card={{ _id: current.id.split(":")[1], name: current.name, revision: current.revision! }}
                                apply={changeOf(current)}
                                toolbar={toolbarOf(current)}
                                hpBusy={busy}
                                close={close}
                            />
                        </SheetRollSet.Provider>
                    ) : (
                        <PreparationWindow editor detach={{ kind: "sheet", key: sheetKey(current) }} hidden={suspended || waiting} title={current.name} close={close}>
                            {toolbarOf(current)}
                            <CampaignNpcs campaign={campaign} only={current.id.split(":")[1]} paused={busy} apply={changeOf(current)} />
                        </PreparationWindow>
                    )}
                </SheetRollSuffix.Provider>
            </SheetRollContext.Provider>
        ),
    })
    // As fichas seguem cada mudança do combate. O hospedeiro não desenha o combate de novo.
    useLayoutEffect(() => {
        if (view && dice) host.publish(new Map(opened.map((actor) => [actor.key!, sheetOf(actor)])))
        else host.hold()
    })
    useLayoutEffect(() => () => host.leave(), [host])
    return (
        <Menu.Provider value={menu}>
            <HpAdjust.Provider value={hpAdjust}>{children}</HpAdjust.Provider>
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
                                checks && <CheckPanel campaign={campaign} checks={checks} actors={view.actors} preset={preset} />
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
                </>
            )}
        </Menu.Provider>
    )
}

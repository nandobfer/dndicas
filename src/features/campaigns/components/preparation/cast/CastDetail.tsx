"use client"

import { useId, useState } from "react"
import { Check, RefreshCw, RotateCcw } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { GlassNumberInput } from "@/components/ui/glass-number-input"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { MonsterPickerModal } from "@/features/monsters/components/instances"
import { useInfiniteNpcs } from "@/features/monsters/api/npcs-queries"
import { CAST_LIMITS, CAST_ORIGIN_LABELS } from "../../../cast/constants"
import type { CastDto, CastMemberDto, CastSheetDto } from "../../../cast/dto"
import { TOKEN_SIDE } from "../../../cast/token-size"
import { fieldLabel, hasOwnSheets, isLinked } from "../../../cast/view"
import type { CastActions } from "../../../hooks/useCampaignCast"
import type { Campaign } from "../../../types"
import { EntryPicker } from "../../journal/EntryPicker"
import { ControlFields, type NpcControl } from "../ControlFields"
import { OriginBadge } from "../structure/ProposalText"
import { WorldSheetDialog } from "../world/WorldSheetDialog"
import { CastTags, StatusMark } from "./CastCard"
import { Choice, Part, type PartProps } from "./cast-ui"
import { CastImageFields } from "./CastImageFields"
import { CastIssues } from "./CastIssues"
import { CastSpent } from "./CastSpent"

const TABS = [
    { value: "sheet", label: "Ficha" },
    { value: "image", label: "Imagem" },
    { value: "token", label: "Token" },
    { value: "control", label: "Permissões" },
] as const
type Tab = (typeof TABS)[number]["value"]

export function CastDetail({ campaign, dto, member, editable, actions, onPrepare, onClose }: { campaign: Campaign; dto: CastDto; member: CastMemberDto; editable: boolean; actions: CastActions; onPrepare: PartProps["onPrepare"]; onClose: () => void }) {
    const [tab, setTab] = useState<Tab>("sheet")
    const part: PartProps = { campaign, member, editable: editable && !member.busy, busy: actions.busy, save: (input) => actions.update(member, input), onPrepare }
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="xl" data-testid="cast-detail">
                <GlassModalHeader>
                    <GlassModalTitle>{member.name}</GlassModalTitle>
                    <GlassModalDescription>{member.busy ? "Em preparo. Dá para mudar quando terminar." : "Só você vê estas escolhas."}</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-5 text-sm text-white/80">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <StatusMark member={member} />
                        <CastTags member={member} />
                    </div>
                    <OptionTabs aria-label="Parte do participante" value={tab} options={TABS} onChange={setTab} />
                    {tab === "sheet" && <SheetPart {...part} actions={actions} ai={dto.ai} />}
                    {tab === "image" && <CastImageFields key={member.revision} {...part} />}
                    {tab === "token" && <TokenPart key={member.revision} {...part} />}
                    {tab === "control" && <ControlPart key={member.revision} {...part} players={dto.players} />}
                    <CastSpent spent={member.spent} />
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

/* ------------------------------------------------------------------ ficha */

function SheetPart({ actions, ai, ...part }: PartProps & { actions: CastActions; ai: CastDto["ai"] }) {
    const { campaign, member, editable, busy, onPrepare } = part
    const [viewing, view] = useState<CastSheetDto | null>(null)
    const own = hasOwnSheets(member)
    const extra = member.sheets.filter((sheet) => sheet.state === "ready").length - member.count
    return (
        <div className="space-y-5">
            <CastIssues member={member} editable={editable} busy={busy} ai={ai.available} actions={actions} onSheet={view} onFix={() => onPrepare("existing", true)} />
            {!own && <WhoPart {...part} ai={ai} />}
            {!isLinked(member) && <AmountPart key={member.revision} {...part} own={own} />}
            {member.sheets.length > 0 && (
                <Part title={member.sheets.length > 1 ? "Fichas" : "Ficha"} hint={extra > 0 ? `O grupo tem ${extra} a mais do que o pedido, porque já foram usadas ou mudadas. Remova em NPCs as que não quiser.` : undefined}>
                    <ul className="space-y-1.5">
                        {member.sheets.map((sheet) => (
                            <li key={sheet.n} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 px-2.5 py-1.5">
                                <span className="min-w-0 flex-1 break-words text-white">{sheet.name}</span>
                                {sheet.hp && (
                                    <span className="text-xs text-white/60">
                                        PV {sheet.hp.current} de {sheet.hp.max}
                                    </span>
                                )}
                                {sheet.state === "pending" && <span className="text-xs text-white/50">Ainda não preparada</span>}
                                {sheet.state === "ready" && sheet.npcId && (
                                    <Button size="sm" variant="ghost" aria-label={`Ver a ficha de ${sheet.name}`} onClick={() => view(sheet)}>
                                        Ver ficha
                                    </Button>
                                )}
                                {sheet.state === "gone" && (
                                    <>
                                        <span className="text-xs text-white/50">Removida por você</span>
                                        {editable && (
                                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void actions.renew(member, sheet.n)}>
                                                <RotateCcw aria-hidden /> Criar de novo
                                            </Button>
                                        )}
                                    </>
                                )}
                            </li>
                        ))}
                    </ul>
                </Part>
            )}
            {(member.warnings.length > 0 || member.review || member.suggestion.length > 0) && (
                <Part title="Revisão opcional" hint="A ficha já pode ser usada. Reveja se quiser.">
                    {member.warnings.length > 0 && (
                        <ul className="list-disc space-y-1 pl-5 text-xs text-white/70">
                            {member.warnings.map((warning) => (
                                <li key={warning}>{warning}</li>
                            ))}
                        </ul>
                    )}
                    {member.suggestion.length > 0 && (
                        <div className="space-y-2 rounded-lg border border-white/10 p-2.5">
                            <p>Você tinha mudado estes dados, e a versão nova traz outros: {member.suggestion.map(fieldLabel).join(", ")}. O seu texto continua na ficha.</p>
                            {editable && (
                                <div className="flex flex-wrap gap-2">
                                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void actions.suggestion(member, true)}>
                                        Usar a versão nova
                                    </Button>
                                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void actions.suggestion(member, false)}>
                                        Ficar com a minha
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}
                    {member.review && editable && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void actions.review(member)}>
                            <Check aria-hidden /> Já conferi
                        </Button>
                    )}
                </Part>
            )}
            {member.trace.length > 0 && (
                <details>
                    <summary className="cursor-pointer rounded text-sm text-white/70 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">De onde veio cada parte ({member.trace.length})</summary>
                    <ul aria-label="Origem de cada parte" className="space-y-1.5 pt-2">
                        {member.trace.map((row, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="min-w-0 flex-1 break-words">
                                    {fieldLabel(row.field)}
                                    {row.label && `: ${row.label}`}
                                </span>
                                {row.origin === "catalog" ? <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px]">{CAST_ORIGIN_LABELS.catalog}</span> : <OriginBadge segment={{ origin: row.origin, sources: row.sources }} />}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {own && editable && <RewritePart member={member} busy={busy} actions={actions} ai={ai} />}
            {viewing?.npcId && <WorldSheetDialog campaign={campaign} sheet={{ kind: "npc", id: viewing.npcId, name: viewing.name, revision: 0, details: "Como a ficha está na mesa agora." }} onClose={() => view(null)} />}
        </div>
    )
}

/** Quem é e de onde vem a ficha, enquanto ela não existe. */
function WhoPart({ campaign, member, editable, busy, save, ai }: PartProps & { ai: CastDto["ai"] }) {
    const [catalog, setCatalog] = useState(false)
    const [other, setOther] = useState(false)
    const [variant, setVariant] = useState(member.sheet.choice?.kind === "variant")
    const disabled = !editable || busy
    const { choice } = member.sheet
    const entries = member.doubt?.entries ?? (member.entry ? [member.entry] : [])
    const suggested = member.doubt?.creatures ?? []
    const creatures = choice && "id" in choice && !suggested.some((row) => row.id === choice.id) ? [{ id: choice.id, name: member.sheet.creature ?? "Criatura do catálogo" }, ...suggested] : suggested
    const creature = (id: string, kind = variant ? ("variant" as const) : ("catalog" as const)) => save({ sheet: { kind, id } })
    return (
        <>
            {(entries.length > 0 || editable) && (
                <Part title="Quem é" hint={member.doubt?.entries.length ? "Existe mais de uma pessoa possível com este nome." : undefined}>
                    {entries.length > 0 && (
                        <div role="radiogroup" aria-label="Quem é" className="space-y-1.5">
                            {entries.map((entry) => (
                                <Choice key={entry.id} checked={member.entry?.id === entry.id} disabled={disabled} title={entry.name} detail="Já está no mundo da campanha" onChoose={() => void save({ entry: entry.id })} />
                            ))}
                            <Choice checked={!member.entry && !member.doubt} disabled={disabled} title="Outra pessoa" detail="Não é ninguém que já está no mundo" onChoose={() => void save({ entry: null })} />
                        </div>
                    )}
                    {editable &&
                        (other ? (
                            <EntryPicker
                                campaignId={campaign.id}
                                value={null}
                                placeholder="Buscar o registro na campanha…"
                                onChange={(entry) => {
                                    if (!entry) return
                                    setOther(false)
                                    void save({ entry: entry.id })
                                }}
                            />
                        ) : (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOther(true)}>
                                É um registro da campanha…
                            </Button>
                        ))}
                </Part>
            )}
            {isLinked(member) ? (
                <p className="text-xs text-white/60">A ficha que esta pessoa já tem é usada como está, com PV, condições e retrato atuais.</p>
            ) : (
                <Part title="De onde vem a ficha">
                    <div role="radiogroup" aria-label="De onde vem a ficha" className="space-y-1.5">
                        {creatures.map((row) => (
                            <Choice key={row.id} checked={!!choice && "id" in choice && choice.id === row.id} disabled={disabled} title={row.name} detail={variant ? "Variante: a IA adapta a criatura ao roteiro" : "Do catálogo, como está"} onChoose={() => void creature(row.id)} />
                        ))}
                        <Choice checked={choice?.kind === "ai"} disabled={disabled || !ai.available} title="Ficha própria" detail={ai.available ? "A IA escreve a partir do roteiro e do livro" : (ai.reason ?? undefined)} onChoose={() => void save({ sheet: { kind: "ai" } })} />
                    </div>
                    {editable && (
                        <div className="flex flex-wrap items-center gap-3">
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setCatalog(true)}>
                                Buscar no catálogo…
                            </Button>
                            {creatures.length > 0 && (
                                <label className="flex items-center gap-2 text-xs">
                                    <Checkbox
                                        checked={variant}
                                        disabled={busy || !ai.available}
                                        onCheckedChange={(on) => {
                                            setVariant(on === true)
                                            if (choice && "id" in choice) void creature(choice.id, on === true ? "variant" : "catalog")
                                        }}
                                    />
                                    Adaptar como variante
                                </label>
                            )}
                        </div>
                    )}
                </Part>
            )}
            {catalog && (
                <MonsterPickerModal
                    campaign
                    mode="monster"
                    useNpcs={useInfiniteNpcs}
                    isOpen
                    onClose={() => setCatalog(false)}
                    onSelect={(monster) => {
                        setCatalog(false)
                        void creature(monster._id)
                    }}
                />
            )}
        </>
    )
}

function AmountPart({ member, editable, busy, save, own }: PartProps & { own: boolean }) {
    const id = useId()
    const [guidance, setGuidance] = useState(member.sheet.guidance)
    const writes = member.sheet.choice?.kind === "ai" || member.sheet.choice?.kind === "variant"
    if (!editable) return null
    return (
        <Part title="Quantidade e preparo">
            <div className="flex flex-wrap items-center gap-3">
                <div role="group" aria-label="Quantidade" className="w-32">
                    <GlassNumberInput min={1} max={CAST_LIMITS.count} allowEmpty={false} value={member.count} onChange={(count) => typeof count === "number" && count !== member.count && void save({ count })} />
                </div>
                <span className="text-xs text-white/60">
                    No roteiro: {member.scripted}. {member.count > 1 && "Cada um tem PV próprio."}
                </span>
            </div>
            <div className="space-y-1.5">
                <span className="block text-xs text-white/70">PV inicial das fichas novas</span>
                <OptionTabs aria-label="PV inicial" value={member.hp} disabled={busy} options={[{ value: "average", label: "Média da ficha" }, { value: "roll", label: "Rolar" }]} onChange={(hp) => void save({ hp })} />
            </div>
            {!member.person && member.count === 1 && (
                <label className="flex items-center gap-2">
                    <Checkbox checked={member.keep} disabled={busy} onCheckedChange={(on) => void save({ keep: on === true })} />
                    Guardar no mundo, para usar em outras sessões
                </label>
            )}
            {writes && !own && (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>
                        Orientação para a IA <span className="font-normal text-white/50">(opcional)</span>
                    </Label>
                    <Textarea id={id} rows={3} maxLength={CAST_LIMITS.guidance} value={guidance} placeholder="Ex.: luta à distância e foge quando está ferido." onChange={(event) => setGuidance(event.target.value)} />
                    <p className="text-xs text-white/60">Não escreva segredos: quem puder ver a ficha lê a descrição dela.</p>
                    {guidance !== member.sheet.guidance && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void save({ guidance })}>
                            Salvar orientação
                        </Button>
                    )}
                </div>
            )}
        </Part>
    )
}

function RewritePart({ member, busy, actions, ai }: { member: CastMemberDto; busy: boolean; actions: CastActions; ai: CastDto["ai"] }) {
    const id = useId()
    const [open, setOpen] = useState(false)
    const [guidance, setGuidance] = useState(member.sheet.guidance)
    const catalog = member.sheet.choice?.kind === "catalog"
    if (!open)
        return (
            <Button size="sm" variant="outline" disabled={busy || (!catalog && !ai.available)} onClick={() => setOpen(true)}>
                <RefreshCw aria-hidden /> Refazer a ficha…
            </Button>
        )
    return (
        <Part title="Refazer a ficha" hint="O que você mudou fica como está, com a versão nova como sugestão. PV, condições e retrato não mudam.">
            {!catalog && (
                <div className="space-y-1.5">
                    <Label htmlFor={id}>
                        O que mudar <span className="font-normal text-white/50">(opcional)</span>
                    </Label>
                    <Textarea id={id} rows={3} maxLength={CAST_LIMITS.guidance} value={guidance} onChange={(event) => setGuidance(event.target.value)} />
                    <p className="text-xs text-white/60">É um novo pedido à IA, com custo.</p>
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void actions.rewrite(member, { guidance }).then((result) => result === "saved" && setOpen(false))}>
                    <RefreshCw aria-hidden /> Refazer
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    Cancelar
                </Button>
            </div>
        </Part>
    )
}

/* ------------------------------------------------------------------ token e permissões */

function TokenPart({ member, editable, busy, save }: PartProps) {
    const id = useId()
    const [name, setName] = useState(member.token.name ?? "")
    const [side, setSide] = useState(String(member.token.side ?? member.token.size))
    const [hidden, setHidden] = useState(member.token.hidden)
    const cells = Number(side.replace(",", "."))
    const valid = cells >= TOKEN_SIDE.min && cells <= TOKEN_SIDE.max
    const disabled = !editable || busy
    return (
        <Part title="Token" hint="Vale para os próximos tokens levados à cena. Os que já estão nela você muda na mesa.">
            <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>Nome no token</Label>
                <Input id={`${id}-name`} value={name} maxLength={CAST_LIMITS.name} disabled={disabled} placeholder="O nome da ficha" onChange={(event) => setName(event.target.value)} />
                <p className="text-xs text-white/60">Os jogadores veem este nome quando o token aparece.{member.count > 1 && " Num grupo, ele ganha um número."}</p>
            </div>
            <div className="space-y-1.5">
                <Label htmlFor={`${id}-side`}>Tamanho, em casas</Label>
                <Input id={`${id}-side`} inputMode="decimal" value={side} disabled={disabled} aria-invalid={!valid} onChange={(event) => setSide(event.target.value)} />
                <p className="text-xs text-white/60">{valid ? `Pela ficha: ${String(member.token.size).replace(".", ",")}.` : `Use de ${String(TOKEN_SIDE.min).replace(".", ",")} a ${TOKEN_SIDE.max}.`}</p>
            </div>
            <label className="flex items-center gap-2">
                <Checkbox checked={hidden} disabled={disabled} onCheckedChange={(on) => setHidden(on === true)} />
                Começa oculto para os jogadores
            </label>
            {editable && (
                <Button size="sm" disabled={busy || !valid} onClick={() => void save({ token: { name: name.trim() || null, side: cells === member.token.size ? null : cells, hidden } })}>
                    Salvar token
                </Button>
            )}
        </Part>
    )
}

function ControlPart({ member, editable, busy, save, players }: PartProps & { players: CastDto["players"] }) {
    const [control, setControl] = useState<NpcControl>(member.control)
    if (isLinked(member)) return <p>A permissão desta ficha é a que ela já tem. Mude em NPCs, em “Gerenciar controle”.</p>
    return (
        <Part title="Quem controla" hint="Vale para todas as fichas deste participante.">
            {editable ? <ControlFields players={players} value={control} onChange={setControl} /> : <p>{players.find((player) => player.id === member.control.memberId)?.name ?? "Mestre"}</p>}
            {control.memberId && control.permissions.read && <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">Este jogador vai ler a ficha inteira, com a descrição. Confira se ela não conta um segredo. As suas anotações continuam só suas.</p>}
            {editable && (
                <Button size="sm" disabled={busy} onClick={() => void save({ control })}>
                    Salvar permissões
                </Button>
            )}
        </Part>
    )
}

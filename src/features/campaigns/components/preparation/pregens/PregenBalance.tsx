import { PREGEN_ROLE_LABELS } from "../../../pregens/constants"
import type { PregenBalance as Balance } from "../../../pregens/balance"

const signed = (value: number) => (value < 0 ? `−${-value}` : `+${value}`)

/** O grupo lado a lado, com contas feitas das fichas. Só avisa: a decisão é do mestre. */
export function PregenBalance({ balance: { rows, notes } }: { balance: Balance }) {
    return (
        <section aria-label="Equilíbrio do grupo" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <h4 className="font-semibold text-white">Equilíbrio do grupo</h4>
            <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-left text-white/80">
                    <thead className="text-xs text-white/60">
                        <tr>
                            {["Personagem", "Função", "Nível", "PV", "CA", "Ataque", "Dano médio"].map((title) => (
                                <th key={title} scope="col" className="py-1 pr-3 font-semibold">
                                    {title}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="tabular-nums">
                        {rows.map(({ id, name, role, stats }) => (
                            <tr key={id} className="border-t border-white/10">
                                <th scope="row" className="max-w-48 truncate py-1.5 pr-3 font-medium text-white">
                                    {name}
                                </th>
                                <td className="py-1.5 pr-3">{role ? PREGEN_ROLE_LABELS[role] : "—"}</td>
                                <td className="py-1.5 pr-3">{stats.level}</td>
                                <td className="py-1.5 pr-3">{stats.hp}</td>
                                <td className="py-1.5 pr-3">{stats.armor}</td>
                                <td className="py-1.5 pr-3">{stats.attack === null ? "—" : signed(stats.attack)}</td>
                                <td className="py-1.5 pr-3">{stats.damage === null ? "—" : stats.damage.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {notes.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-amber-100">
                    {notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            ) : (
                <p className="text-white/60">Nada chama atenção nestes números.</p>
            )}
        </section>
    )
}

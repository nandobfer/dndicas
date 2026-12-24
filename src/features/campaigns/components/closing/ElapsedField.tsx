"use client"

import { DurationField } from "../preparation/arcs/DurationField"

/** Quanto a história andou nesta sessão (DND-141). É outra coisa, e não o tempo que o grupo jogou. */
export const ElapsedField = ({ value, onChange, disabled }: { value: number | null; onChange: (hours: number | null) => void; disabled?: boolean }) => <DurationField label="Quanto tempo passou na história?" hint="Opcional. Sem resposta, nenhum relógio anda por causa desta sessão." value={value} disabled={disabled} onChange={onChange} />

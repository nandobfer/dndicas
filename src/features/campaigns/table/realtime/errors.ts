/** A sala não respondeu e a consulta também não disse se a operação valeu. */
export class UnconfirmedOperation extends Error {}

/** A sala recusou o comando: a mesa mudou ou a permissão acabou. */
export class CommandRefused extends Error {}

/** Prazo, em ms, para a mesa confirmar uma alteração. Depois dele, a projeção local sai e a mesa é relida. */
export const CONFIRM_WITHIN = 9000

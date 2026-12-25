/** A sala não respondeu e a consulta também não disse se a operação valeu. */
export class UnconfirmedOperation extends Error {}

/** A sala recusou o comando: a mesa mudou ou a permissão acabou. */
export class CommandRefused extends Error {}

import type { AbstractIntlMessages } from 'next-intl';

/** Guide prose is consumed by server pages and metadata only. */
export function clientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const formulas = messages.formulas;
  if (!formulas || typeof formulas === 'string') return messages;
  const clientFormulas = { ...formulas };
  delete clientFormulas.entries;
  return { ...messages, formulas: clientFormulas };
}

/**
 * What someone typed, as words that are safe inside a PostgREST filter: commas
 * and brackets split it, quotes and wildcards would change its meaning.
 */
export function searchWords(query: string): string[] {
  return query.slice(0, 80).split(/[\s,()"\\%*]+/).filter(Boolean).slice(0, 6);
}

/**
 * One `.or()` filter per word. Chained they mean AND, so "Smith, John" and
 * "john smith" both find John Smith.
 */
export function customerFilters(words: string[]): string[] {
  return words.map((word) => {
    const clauses = [`full_name.ilike.%${word}%`, `phone.ilike.%${word}%`, `email.ilike.%${word}%`];
    // However the number was typed or saved: 07700…, +447700…
    const digits = /^\+?\d{3,}$/.test(word) ? word.replace(/^(\+?44|0+)/, "") : "";
    if (digits) clauses.push(`phone_e164.ilike.%${digits}%`);
    return clauses.join(",");
  });
}

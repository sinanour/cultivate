/**
 * SQL condition that `alias` is its owner's current address or venue record: no other record is newer. A record
 * without an effectiveFrom is the oldest. Same rule as pickCurrentHistory and the *_current_venues views.
 *
 * Use this rather than DISTINCT ON where other conditions can leave out the current record, since DISTINCT ON would
 * then pick a former one.
 */
export function sqlIsCurrentHistory(
    table: 'participant_address_history' | 'activity_venue_history',
    alias: string
): string {
    const owner = table === 'participant_address_history' ? 'participantId' : 'activityId';
    return `NOT EXISTS (
        SELECT 1 FROM ${table} newer
        WHERE newer."${owner}" = ${alias}."${owner}"
          AND (
              newer."effectiveFrom" > ${alias}."effectiveFrom"
              OR (${alias}."effectiveFrom" IS NULL AND newer."effectiveFrom" IS NOT NULL)
          )
    )`;
}

/**
 * Utility functions for transforming participant data
 */

import { AgeCohort, calculateParticipantCohort } from './age-cohort.utils';

/** Why the dates of a participant's life are invalid, or null when they are valid. Either may be unknown. */
export function lifeDatesError(
    dateOfBirth: Date | null | undefined,
    dateOfDeath: Date | null | undefined,
    now: Date = new Date()
): string | null {
    if (dateOfBirth && dateOfBirth >= now) return 'Date of birth must be in the past';
    if (dateOfDeath && dateOfDeath >= now) return 'Date of death cannot be in the future';
    if (dateOfBirth && dateOfDeath && dateOfDeath < dateOfBirth) return 'Date of death cannot be before the date of birth';
    return null;
}

export interface PopulationData {
    id: string;
    name: string;
}

export interface ParticipantWithPopulations {
    dateOfBirth?: Date | null;
    dateOfDeath?: Date | null;
    participantPopulations?: Array<{
        population: PopulationData;
    }>;
}

/** A participant as the API returns it: its populations flattened, and its age cohort added. */
export type ParticipantResponse<P extends ParticipantWithPopulations> = Omit<P, 'participantPopulations'> & {
    populations: PopulationData[];
    ageCohort: AgeCohort;
};

/**
 * Transforms a single participant response to include flattened populations array and ageCohort
 * Converts participantPopulations relation to a simple populations array
 * Calculates ageCohort from dateOfBirth and dateOfDeath
 */
export function transformParticipantResponse<P extends ParticipantWithPopulations>(
    participant: P,
    referenceDate?: Date
): ParticipantResponse<P> {
    if (!participant) {
        return participant;
    }

    const { participantPopulations, ...rest } = participant;

    return {
        ...rest,
        populations: participantPopulations?.map(pp => pp.population) || [],
        ageCohort: calculateParticipantCohort(participant, referenceDate)
    };
}

/**
 * Transforms an array of participant responses to include flattened populations arrays and ageCohort
 */
export function transformParticipantResponses<P extends ParticipantWithPopulations>(
    participants: P[],
    referenceDate?: Date
): ParticipantResponse<P>[] {
    return participants.map(p => transformParticipantResponse(p, referenceDate));
}

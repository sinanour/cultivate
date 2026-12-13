/**
 * Country and state/province names, used to recognize them in addresses.
 */

export interface StateRegion {
    /** Full name, e.g. "Ontario" */
    name: string;
    /** ISO 3166-1 alpha-2 code of its country */
    country: string;
}

/** Lowercases a name and drops accents and punctuation, so that spellings can be compared. */
export function normalizeName(name: string): string {
    return name
        .normalize('NFD')
        .replace(/[̀-ͯ.'’]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

// Countries whose addresses usually abbreviate the state or province. On a clash, such as WA, the first one wins
// unless the country is known.
const STATES: Record<string, Record<string, string>> = {
    US: {
        AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
        CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii',
        ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
        ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
        MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
        NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
        OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
        TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
        WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
    },
    CA: {
        AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador',
        NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island',
        PEI: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
    },
    AU: {
        ACT: 'Australian Capital Territory', NSW: 'New South Wales', NT: 'Northern Territory', QLD: 'Queensland',
        SA: 'South Australia', TAS: 'Tasmania', VIC: 'Victoria', WA: 'Western Australia',
    },
};

const COUNTRY_ALIASES: Record<string, string> = {
    us: 'US', usa: 'US', 'united states of america': 'US',
    uk: 'GB', gb: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB',
    'czech republic': 'CZ', turkey: 'TR', holland: 'NL', 'the netherlands': 'NL', 'hong kong': 'HK',
    'ivory coast': 'CI', 'republic of ireland': 'IE', 'democratic republic of the congo': 'CD',
    'republic of the congo': 'CG', myanmar: 'MM', burma: 'MM',
};

// Languages in which country names are recognized. English comes first, so it wins if two names clash.
const COUNTRY_NAME_LANGUAGES = ['en', 'fr', 'de', 'es', 'it', 'nl', 'pt'];

// Codes that Intl names but that are not countries.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'QO', 'UN', 'XA', 'XB', 'ZZ']);

function buildCountryNames(): Map<string, string> {
    const names = new Map(Object.entries(COUNTRY_ALIASES));
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const codes = letters
        .flatMap((first) => letters.map((second) => first + second))
        // Skip codes that were replaced by another, such as DD by DE.
        .filter((code) => !NOT_COUNTRIES.has(code) && Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`);

    for (const language of COUNTRY_NAME_LANGUAGES) {
        const displayNames = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' });
        for (const code of codes) {
            const name = displayNames.of(code);
            const key = name && normalizeName(name);
            if (key && !names.has(key)) names.set(key, code);
        }
    }
    return names;
}

const COUNTRY_NAMES = buildCountryNames();

const STATES_BY_NAME = new Map<string, StateRegion>();
const STATES_BY_ABBREVIATION = new Map<string, StateRegion[]>();
for (const [country, states] of Object.entries(STATES)) {
    for (const [abbreviation, name] of Object.entries(states)) {
        const state = { name, country };
        STATES_BY_NAME.set(normalizeName(name), state);
        STATES_BY_ABBREVIATION.set(abbreviation, [...(STATES_BY_ABBREVIATION.get(abbreviation) ?? []), state]);
    }
}

/** The ISO 3166-1 alpha-2 code of a country, given its name or a common abbreviation. */
export function findCountryCode(name: string): string | undefined {
    return COUNTRY_NAMES.get(normalizeName(name));
}

export function findStateByName(name: string): StateRegion | undefined {
    return STATES_BY_NAME.get(normalizeName(name));
}

/**
 * Finds a state by its abbreviation, in any letter case.
 * @param country - If it has states with abbreviations, only those are considered
 */
export function findStateByAbbreviation(abbreviation: string, country?: string): StateRegion | undefined {
    const matches = STATES_BY_ABBREVIATION.get(abbreviation.replace(/\./g, '').toUpperCase()) ?? [];
    return country ? matches.find((state) => state.country === country) : matches[0];
}

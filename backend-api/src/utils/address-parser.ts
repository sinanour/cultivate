/**
 * Address Parser
 *
 * Splits a freeform address into the fields of a structured Nominatim query, and fills in the city, state and country
 * that the address leaves out from the geographic area it lies in.
 *
 * Nominatim ignores a house number that it cannot find in the given city, so a wrongly guessed city can produce
 * a plausible but wrong match. When in doubt, the parser therefore leaves text where the query finds nothing,
 * which makes the caller fall back to a freeform query.
 */

import { AreaType } from '@prisma/client';
import { findCountryCode, findStateByAbbreviation, findStateByName, normalizeName } from './address-regions';

/** The fields of a structured query. See https://nominatim.org/release-docs/latest/api/Search/#structured-query */
export interface StructuredAddress {
    amenity?: string;
    street?: string;
    city?: string;
    county?: string;
    state?: string;
    /** ISO 3166-1 alpha-2 code where known, otherwise a name */
    country?: string;
    postalcode?: string;
}

export interface AddressArea {
    name: string;
    areaType: AreaType;
}

type AreaFields = Pick<StructuredAddress, 'city' | 'county' | 'state' | 'country'>;

// Street types that follow the name, as in "Main Street".
const STREET_SUFFIXES = new Set(
    (
        'street st avenue ave av road rd drive dr boulevard blvd lane ln court ct crescent cres place pl terrace ter ' +
        'parkway pkwy highway hwy way circle cir square sq trail trl gate close mews turnpike expressway expy loop row'
    ).split(' ')
);

// Street types that precede the name, as in "Rue Ontario".
const STREET_PREFIXES = new Set(
    'rue avenue boulevard chemin place allee quai calle avenida carrera paseo plaza via viale piazza corso rua highway hwy route'.split(
        ' '
    )
);

// Street types that are joined to the name, as in "Hauptstraße".
const STREET_COMPOUND = /\p{L}(?:straße|strasse|str\.?|straat|gasse|weg|platz|allee|laan|plein|gatan|vej|gade)$/iu;

const DIRECTIONS = new Set('n s e w ne nw se sw north south east west northeast northwest southeast southwest'.split(' '));

// States that share their name with a city. Without another city in the address, the name means the city.
const CITY_STATES = new Set(['new york', 'washington', 'quebec', 'victoria']);

const COMMON_COUNTRIES = new Set(['US', 'CA', 'GB', 'AU']);

const HOUSE_NUMBER = /^\d+[a-z]?(?:[-/]\d+[a-z]?)?$/i;

// Nominatim finds nothing if the query includes a unit, so these are removed.
const UNIT_TYPE = '(?:apartment|apt|unit|suite|ste|room|rm|building|bldg|floor|level)';
const UNIT_PATTERNS = [
    new RegExp(`\\b${UNIT_TYPE}\\b\\.?\\s*#?\\s*(?:\\d+[a-z]?(?:-\\d+)?|[a-z](?:-?\\d+)?)(?![\\p{L}\\p{N}'’.-])`, 'giu'),
    /\b(?:apt|unit|suite|ste)\d+[a-z]?\b/gi,
    /\b\d+(?:st|nd|rd|th)\s+(?:floor|fl)\b\.?/gi,
    /#\s*\w+(?:-\w+)?/g,
];

const NOT_AN_ADDRESS_LINE = /^(?:c\/o\b|attn\b|p\.?\s*o\.?\s*box\b)/i;

const CANADIAN_POSTCODE = /\b([a-z]\d[a-z])[ -]?(\d[a-z]\d)\b/i;
const BRITISH_POSTCODE = /\b([a-z]{1,2}\d[a-z\d]?)\s+(\d[a-z]{2})\b/i;
const NUMERIC_POSTCODE = /^\d{4,6}(?:-\d{4})?$/;

const words = (text: string) => text.split(' ').filter(Boolean);
const sameName = (a: string, b: string) => normalizeName(a) === normalizeName(b);
const isSuffix = (word: string | undefined) => !!word && STREET_SUFFIXES.has(normalizeName(word));
const isPrefix = (word: string | undefined) => !!word && STREET_PREFIXES.has(normalizeName(word));
const isDirection = (word: string | undefined) => !!word && DIRECTIONS.has(normalizeName(word));

/** Reads the structured fields that a geographic area and its ancestors stand for. */
function readAreas(areas: AddressArea[]): AreaFields {
    const nameOf = (...types: AreaType[]) => areas.find((area) => types.includes(area.areaType))?.name.trim() || undefined;

    const countryName = nameOf(AreaType.COUNTRY);
    const country = countryName && (findCountryCode(countryName) ?? countryName);
    const stateName = nameOf(AreaType.STATE, AreaType.PROVINCE);
    const state = stateName && (findStateByAbbreviation(stateName, country)?.name ?? stateName);
    return {
        city: nameOf(AreaType.CITY),
        county: nameOf(AreaType.COUNTY),
        state,
        country: country ?? (state && findStateByName(state)?.country),
    };
}

/** Splits an address at its commas and line breaks, without the parts that do not help to locate it. */
function splitSegments(address: string): string[] {
    const segments = address
        .replace(/\([^)]*\)/g, ' ')
        .split(/[,;\r\n]+/)
        .map((segment) => {
            const withoutUnit = UNIT_PATTERNS.reduce((text, pattern) => text.replace(pattern, ' '), segment);
            return withoutUnit
                .replace(/\s+/g, ' ')
                .replace(/^[\s\-–—]+|[\s\-–—]+$/g, '');
        })
        .filter((segment) => segment && !NOT_AN_ADDRESS_LINE.test(segment));

    // "100, Queen Street West" is how OpenStreetMap itself writes addresses.
    for (let i = 0; i < segments.length - 1; i++) {
        if (HOUSE_NUMBER.test(segments[i]) && /^\p{L}/u.test(segments[i + 1])) {
            segments.splice(i, 2, `${segments[i]} ${segments[i + 1]}`);
        }
    }
    return segments;
}

/** Removes a Canadian or British postcode, whose format is distinctive enough to find anywhere in the address. */
function takeDistinctPostcode(segments: string[], fields: StructuredAddress): void {
    for (const [pattern, country] of [[CANADIAN_POSTCODE, 'CA'], [BRITISH_POSTCODE, 'GB']] as const) {
        const index = segments.findIndex((segment) => pattern.test(segment));
        if (index === -1) continue;

        const [match, start, end] = pattern.exec(segments[index])!;
        fields.postalcode = `${start} ${end}`.toUpperCase();
        fields.country = country;
        segments[index] = segments[index].replace(match, ' ').replace(/\s+/g, ' ').trim();
        if (!segments[index]) segments.splice(index, 1);
        return;
    }
}

/** Whether the words end in an unfinished street, such as "12 Rue", so that the word after them belongs to it. */
function endsInStreetPrefix(remaining: string[]): boolean {
    return isPrefix(remaining[remaining.length - 1]) && remaining.length <= 2;
}

/**
 * Removes the postcode, country or state at the end of the address, whichever comes last.
 * @returns Whether it removed one
 */
function takeTrailingRegion(segments: string[], fields: StructuredAddress, area: AreaFields): boolean {
    const last = segments.length - 1;
    if (last < 0) return false;
    const segment = words(segments[last]);

    const take = (count: number, found: StructuredAddress): true => {
        Object.assign(fields, found);
        const remaining = segment.slice(0, segment.length - count).join(' ');
        if (remaining) segments[last] = remaining;
        else segments.pop();
        return true;
    };

    const lastWord = segment[segment.length - 1];
    const before = segment.slice(0, -1);
    if (!fields.postalcode && NUMERIC_POSTCODE.test(lastWord)) {
        const beforeWord = before[before.length - 1];
        const followsState = !!beforeWord && !!findStateByAbbreviation(beforeWord);
        const endsWholeAddress = HOUSE_NUMBER.test(segment[0]) && before.length > 2 && lastWord.length >= 5;
        if (
            !isSuffix(beforeWord) && !isPrefix(beforeWord) &&
            (last > 0 || followsState || endsWholeAddress)
        ) {
            return take(1, { postalcode: lastWord });
        }
    }

    // Names, longest first so that "New Mexico" is not read as "Mexico".
    for (let count = Math.min(segment.length, 6); count > 0; count--) {
        const isWholeSegment = count === segment.length;
        const remaining = segment.slice(0, segment.length - count);
        if (isWholeSegment ? last === 0 : !remaining.some((word) => /\p{L}/u.test(word))) continue;
        if (endsInStreetPrefix(remaining)) continue;

        const name = segment.slice(-count).join(' ');
        const isCity = CITY_STATES.has(normalizeName(name)) || (!!area.city && sameName(name, area.city));
        if (isCity && (!isWholeSegment || last < 2 || scoreStreet(segments[last - 1]) > 0)) continue;

        if (!fields.state) {
            if (area.state && sameName(name, area.state) && (!fields.country || fields.country === area.country)) {
                return take(count, { state: area.state });
            }
            const state = findStateByName(name);
            // The country rather than the state of Georgia, if the venue is there.
            const meansCountry = !!area.country && findCountryCode(name) === area.country;
            if (state && !meansCountry && (!fields.country || fields.country === state.country)) {
                return take(count, { state: state.name, country: state.country });
            }
        }
        const isAreaCountry = !!area.country && sameName(name, area.country);
        const code = findCountryCode(name) ?? (isAreaCountry ? area.country : undefined);
        // Streets are named after countries too, so "12 Old Jordan" needs a comma before most of them.
        const isPlausible = isWholeSegment || last > 0 || code === area.country || COMMON_COUNTRIES.has(code ?? '');
        if (code && isPlausible && (!fields.country || fields.country === code)) return take(count, { country: code });
    }

    return takeTrailingAbbreviation(segments, segment, fields, area, take);
}

function takeTrailingAbbreviation(
    segments: string[],
    segment: string[],
    fields: StructuredAddress,
    area: AreaFields,
    take: (count: number, found: StructuredAddress) => true
): boolean {
    const last = segments.length - 1;
    const abbreviation = segment[segment.length - 1];
    const before = segment.slice(0, -1);
    const isWholeSegment = before.length === 0;
    if (fields.state || !/^\p{L}[\p{L}.]{1,4}$/u.test(abbreviation) || (isWholeSegment && last === 0)) return false;

    // Lowercase words such as "de" and "la" are only abbreviations if their position says so.
    const isUppercase = abbreviation === abbreviation.toUpperCase();
    if (!isUppercase && !isWholeSegment && !fields.postalcode) return false;
    if (!isWholeSegment && !before.some((word) => /\p{L}/u.test(word))) return false;
    // "Main St NE" and "Oak CT"
    if (isDirection(abbreviation) && (isWholeSegment ? isSuffix(words(segments[last - 1]).pop()) : isSuffix(before[before.length - 1]))) {
        return false;
    }
    if (isSuffix(abbreviation) && !isWholeSegment && HOUSE_NUMBER.test(before[0]) && !before.slice(1).some(isSuffix)) return false;
    if (endsInStreetPrefix(before)) return false;

    const code = abbreviation.replace(/\./g, '').toUpperCase();
    if (code === 'CA' && !fields.country) {
        // Canada rather than California, if a province precedes it or the venue is in Canada.
        const previous = isWholeSegment ? words(segments[last - 1]) : before;
        const followsProvince =
            !!findStateByAbbreviation(previous[previous.length - 1], 'CA') || findStateByName(previous.join(' '))?.country === 'CA';
        if (followsProvince || area.country === 'CA') return take(1, { country: 'CA' });
    }

    const localState = findStateByAbbreviation(abbreviation, fields.country ?? area.country);
    if (localState) return take(1, { state: localState.name, country: localState.country });
    if (fields.country) return false;
    // Germany rather than Delaware, if the venue is in Germany.
    if (code === area.country) return take(1, { country: code });
    const state = findStateByAbbreviation(abbreviation);
    return !!state && take(1, { state: state.name, country: state.country });
}

/** How much a segment looks like a street: 0 if not at all. */
function scoreStreet(segment: string): number {
    const parts = words(segment);
    const hasNumber = parts.length > 1 && HOUSE_NUMBER.test(parts[0]);
    const endsInNumber = parts.length > 1 && HOUSE_NUMBER.test(parts[parts.length - 1]);

    let end = parts.length;
    while (end > 1 && (isDirection(parts[end - 1]) || HOUSE_NUMBER.test(parts[end - 1]))) end--;
    const hasType =
        (end > 1 && isSuffix(parts[end - 1])) ||
        (hasNumber && parts.slice(2).some(isSuffix)) ||
        (parts.length > 1 && isPrefix(parts[hasNumber ? 1 : 0])) ||
        parts.some((part) => STREET_COMPOUND.test(part));

    return (hasType ? 2 : 0) + (hasNumber || endsInNumber ? 1 : 0);
}

/** Separates a street from the place that follows it without a comma, as in "100 Queen St W Toronto". */
function splitStreet(segment: string, areas: AddressArea[]): [street: string, place?: string] {
    const parts = words(segment);

    for (const { name } of areas) {
        const start = parts.length - words(normalizeName(name)).length;
        if (start >= 2 && sameName(parts.slice(start).join(' '), name) && !endsInStreetPrefix(parts.slice(0, start))) {
            return [parts.slice(0, start).join(' '), parts.slice(start).join(' ')];
        }
    }

    if (!HOUSE_NUMBER.test(parts[0])) return [segment];
    let end = -1;
    parts.forEach((part, index) => {
        // After another street type, "St" is short for "Saint", as in "Main St St Louis".
        const isSaint = normalizeName(part) === 'st' && end !== -1;
        if (index >= 2 && isSuffix(part) && !isSaint) end = index;
    });
    if (end === -1) return [segment];
    if (HOUSE_NUMBER.test(parts[end + 1] ?? '')) end++; // "County Road 12"
    if (isDirection(parts[end + 1])) end++;
    return [parts.slice(0, end + 1).join(' '), parts.slice(end + 1).join(' ') || undefined];
}

/** Removes the unit from "5-100 Queen St", where the country writes it in front of the house number. */
function removeUnitPrefix(street: string, country: string | undefined): string {
    if (country === 'CA') return street.replace(/^\d+[a-z]?\s?[-–]\s?(?=\d+[a-z]?\s)/i, '');
    if (country === 'AU' || country === 'NZ') return street.replace(/^\d+[a-z]?\s?\/\s?(?=\d+[a-z]?\s)/i, '');
    return street;
}

/** Assigns the places after the street, which go from small to large, to the city and county. */
function assignPlaces(places: string[], fields: StructuredAddress, areas: AddressArea[], area: AreaFields): void {
    const remaining = places.filter((place) => {
        if (!fields.county && (/\scounty$/i.test(place) || (area.county && sameName(place, area.county) && places.length > 1))) {
            fields.county = place;
            return false;
        }
        // The area knows which city its neighbourhoods and communities are part of.
        const isWithinCity =
            !!area.city && !sameName(place, area.city) &&
            areas.some(
                ({ name, areaType }) =>
                    (areaType === AreaType.NEIGHBOURHOOD || areaType === AreaType.COMMUNITY) && sameName(place, name)
            );
        return !isWithinCity;
    });
    if (remaining.length > 0) fields.city = remaining[remaining.length - 1];
}

/** Fills in what the address leaves out, unless the address contradicts the area. */
function fillFromArea(fields: StructuredAddress, area: AreaFields): void {
    if (fields.country && area.country && !sameName(fields.country, area.country)) return;
    fields.country ??= area.country;

    if (fields.state && area.state && !sameName(fields.state, area.state)) return;
    fields.state ??= area.state;

    if (fields.city || (fields.county && area.county && !sameName(fields.county, area.county))) return;
    fields.city = area.city;
    // Within a city, the county would add nothing.
    if (!fields.city) fields.county ??= area.county;
}

/**
 * Parse a freeform address into the fields of a structured query
 *
 * @param address - The address as entered by the user
 * @param areas - The geographic area that the address lies in, followed by its ancestors from closest to most distant
 * @returns The structured address, or null if the address could not be parsed
 */
export function parseAddress(address: string, areas: AddressArea[] = []): StructuredAddress | null {
    const area = readAreas(areas);
    const fields: StructuredAddress = {};
    const segments = splitSegments(address);

    takeDistinctPostcode(segments, fields);
    while (takeTrailingRegion(segments, fields, area));
    const hasRegion = !!(fields.state || fields.country || fields.postalcode);

    const scores = segments.map(scoreStreet);
    const streetIndex = scores.indexOf(Math.max(...scores, 1));

    let places: string[];
    if (streetIndex !== -1) {
        const [street, place] = splitStreet(segments[streetIndex], areas);
        fields.street = removeUnitPrefix(street, fields.country ?? area.country);
        places = [...(place ? [place] : []), ...segments.slice(streetIndex + 1)];
    } else if (segments.length > 1 || (segments.length === 1 && !hasRegion && !areas.some(({ name }) => sameName(name, segments[0])))) {
        // Without a street, the first part names the place itself, such as "City Hall".
        fields.amenity = segments[0];
        places = segments.slice(1);
    } else {
        places = segments;
    }

    // Some countries write the postcode in front of the city, as in "10117 Berlin".
    places = places.map((place) => {
        const match = /^(\d{4,6}) (\D+)$/.exec(place);
        if (!match || fields.postalcode) return place;
        fields.postalcode = match[1];
        return match[2];
    });
    assignPlaces(places, fields, areas, area);

    // A region on its own means that the rest of the address was not understood.
    if (!fields.street && !fields.amenity && !fields.city) return null;

    fillFromArea(fields, area);
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as StructuredAddress;
}

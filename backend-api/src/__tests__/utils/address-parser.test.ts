import { AreaType } from '@prisma/client';
import { AddressArea, StructuredAddress, parseAddress } from '../../utils/address-parser';

const area = (areaType: AreaType, name: string): AddressArea => ({ areaType, name });

const TORONTO = [
    area('NEIGHBOURHOOD', 'Kensington'),
    area('CITY', 'Toronto'),
    area('CLUSTER', 'Toronto Cluster'),
    area('PROVINCE', 'Ontario'),
    area('COUNTRY', 'Canada'),
    area('CONTINENT', 'North America'),
];
const IN_TORONTO = { city: 'Toronto', state: 'Ontario', country: 'CA' };

describe('parseAddress', () => {
    describe('without a geographic area', () => {
        it.each<[string, StructuredAddress]>([
            [
                '100 Queen St W, Toronto, ON M5H 2N2, Canada',
                { street: '100 Queen St W', city: 'Toronto', state: 'Ontario', postalcode: 'M5H 2N2', country: 'CA' },
            ],
            [
                '350 5th Ave New York NY 10118',
                { street: '350 5th Ave', city: 'New York', state: 'New York', postalcode: '10118', country: 'US' },
            ],
            [
                '123 Main St St Louis MO 63101',
                { street: '123 Main St', city: 'St Louis', state: 'Missouri', postalcode: '63101', country: 'US' },
            ],
            [
                '1 Infinite Loop, Cupertino, CA 95014',
                { street: '1 Infinite Loop', city: 'Cupertino', state: 'California', postalcode: '95014', country: 'US' },
            ],
            ['100 Central Ave, Albuquerque New Mexico', { street: '100 Central Ave', city: 'Albuquerque', state: 'New Mexico', country: 'US' }],
            [
                '10 Downing St, Westminster, London SW1A 2AA',
                { street: '10 Downing St', city: 'London', postalcode: 'SW1A 2AA', country: 'GB' },
            ],
            [
                '100 George St, Sydney NSW 2000',
                { street: '100 George St', city: 'Sydney', state: 'New South Wales', postalcode: '2000', country: 'AU' },
            ],
            [
                'Unter den Linden 77, 10117 Berlin, Deutschland',
                { street: 'Unter den Linden 77', city: 'Berlin', postalcode: '10117', country: 'DE' },
            ],
            [
                '5 rue de la Paix, 75002 Paris, France',
                { street: '5 rue de la Paix', city: 'Paris', postalcode: '75002', country: 'FR' },
            ],
            [
                '100 Main St, Springfield, Sangamon County, Illinois',
                { street: '100 Main St', city: 'Springfield', county: 'Sangamon County', state: 'Illinois', country: 'US' },
            ],
            ['100, Queen Street West, Toronto, Ontario', { ...IN_TORONTO, street: '100 Queen Street West' }],
            ['100 Queen St W\nToronto ON', { ...IN_TORONTO, street: '100 Queen St W' }],
        ])('should parse %j', (address, expected) => {
            expect(parseAddress(address)).toEqual(expected);
        });

        it('should tell a city from the state of the same name', () => {
            expect(parseAddress('City Hall, 100 Main St, New York')).toEqual({ street: '100 Main St', city: 'New York' });
            expect(parseAddress('12 Pine St, Seattle, Washington')).toMatchObject({ city: 'Seattle', state: 'Washington' });
        });

        it('should search for a named place if there is no street', () => {
            expect(parseAddress('Empire State Building, New York')).toEqual({ amenity: 'Empire State Building', city: 'New York' });
        });

        it('should prefer the street over the name of the place', () => {
            expect(parseAddress('3 Rivers Community Centre, 100 Main St, Pittsburgh, PA')).toMatchObject({
                street: '100 Main St',
                city: 'Pittsburgh',
            });
        });

        it.each(['', ' , ', 'M5H 2N2', 'Unit 5', 'PO Box 12'])('should return null for %j', (address) => {
            expect(parseAddress(address)).toBeNull();
        });
    });

    describe('with a geographic area', () => {
        it('should fill in the missing city, state and country from the area and its ancestors', () => {
            expect(parseAddress('100 Queen St W', TORONTO)).toEqual({ ...IN_TORONTO, street: '100 Queen St W' });
        });

        it('should keep an explicit city and fill in only what is missing', () => {
            expect(parseAddress('100 Main St, Mississauga', TORONTO)).toEqual({
                street: '100 Main St',
                city: 'Mississauga',
                state: 'Ontario',
                country: 'CA',
            });
        });

        it('should not fill in fields that contradict the address', () => {
            expect(parseAddress('100 Main St, NY 14202', TORONTO)).toEqual({
                street: '100 Main St',
                state: 'New York',
                postalcode: '14202',
                country: 'US',
            });
            expect(parseAddress('100 Main St, AB', TORONTO)).toEqual({ street: '100 Main St', state: 'Alberta', country: 'CA' });
        });

        it('should replace a neighbourhood with its city', () => {
            expect(parseAddress('100 Baldwin St, Kensington', TORONTO)).toEqual({ ...IN_TORONTO, street: '100 Baldwin St' });
        });

        it('should fill in the county if there is no city', () => {
            const areas = [area('COUNTY', 'Erie County'), area('STATE', 'NY'), area('COUNTRY', 'USA')];
            expect(parseAddress('100 Main St', areas)).toEqual({
                street: '100 Main St',
                county: 'Erie County',
                state: 'New York',
                country: 'US',
            });
        });

        it('should use the country to interpret ambiguous names and abbreviations', () => {
            expect(parseAddress('100 Main St, Vancouver, CA', TORONTO)).toMatchObject({ city: 'Vancouver', country: 'CA' });
            expect(
                parseAddress('12 Rustaveli Ave, Georgia', [area('CITY', 'Tbilisi'), area('COUNTRY', 'Georgia')])
            ).toEqual({ street: '12 Rustaveli Ave', city: 'Tbilisi', country: 'GE' });
            expect(
                parseAddress('1 Hay St, WA', [area('CITY', 'Perth'), area('COUNTRY', 'Australia')])
            ).toEqual({ street: '1 Hay St', city: 'Perth', state: 'Western Australia', country: 'AU' });
        });

        it.each([
            ['Unit 5, 100 Queen St W', '100 Queen St W'],
            ['100 Queen St W #1204', '100 Queen St W'],
            ['100 Queen St W Unit 5 Toronto', '100 Queen St W'],
            ['100 King St E 2nd Floor', '100 King St E'],
            ['5-100 Queen Street West', '100 Queen Street West'],
        ])('should remove the unit from %j', (address, street) => {
            expect(parseAddress(address, TORONTO)).toEqual({ ...IN_TORONTO, street });
        });

        it.each(['100 St Clair Ave W', '55 Ontario St', '12 Oak CT', '100 Main St NE', '12 County Road 12', 'Rue Ste-Catherine', '1200 Rue Ontario'])(
            'should keep the street %j whole',
            (street) => {
                expect(parseAddress(street, TORONTO)).toEqual({ ...IN_TORONTO, street });
            }
        );
    });
});

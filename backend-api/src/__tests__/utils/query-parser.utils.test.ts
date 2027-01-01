import { parseQueryString } from '../../utils/query-parser.utils';

describe('parseQueryString', () => {
    it('reads nested parameters', () => {
        expect(parseQueryString('filter[name]=ana&filter[range][from]=2026')).toEqual({
            filter: { name: 'ana', range: { from: '2026' } },
        });
    });

    it.each(['ids', 'ids[]', 'filter[ids]', 'filter[ids][]'])('keeps a long list in %s an array', (name) => {
        const values = Array.from({ length: 150 }, (_, i) => `id-${i}`);
        const parsed = parseQueryString(values.map((value) => `${name}=${value}`).join('&')) as {
            ids?: string[];
            filter?: { ids: string[] };
        };
        expect(parsed.ids ?? parsed.filter?.ids).toEqual(values);
    });

    it('reads indexed lists', () => {
        expect(parseQueryString('ids[0]=a&ids[30]=b')).toEqual({ ids: ['a', 'b'] });
    });
});

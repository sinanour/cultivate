import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { AreaPicker } from '../pickers';
import { GeographicAreaService } from '../../../services/api/geographic-area.service';

vi.mock('../../../services/api/geographic-area.service');

const areas = [
    { id: 'a1', name: 'Downtown', areaType: 'NEIGHBOURHOOD' },
    { id: 'a2', name: 'Riverside', areaType: 'NEIGHBOURHOOD' },
];

describe('AreaPicker', () => {
    beforeEach(() => vi.clearAllMocks());

    it('shows the current area, enabled, before the options have loaded', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockReturnValue(new Promise(() => {}));
        const { container } = render(<AreaPicker value="a1" onChange={vi.fn()} initialLabel="Downtown" />);
        const trigger = createWrapper(container).findSelect()!.findTrigger().getElement();
        expect(trigger.textContent).toBe('Downtown');
        expect(trigger.hasAttribute('disabled')).toBe(false);
    });

    it('does not reload the options when another area is chosen', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockImplementation(async () => ({ data: [...areas] }) as never);
        const { container, rerender } = render(<AreaPicker value="a1" onChange={vi.fn()} initialLabel="Downtown" />);
        await act(async () => {});
        const loads = vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mock.calls.length;

        rerender(<AreaPicker value="a2" onChange={vi.fn()} initialLabel="Downtown" />);
        await act(async () => {});
        expect(createWrapper(container).findSelect()!.findTrigger().getElement().textContent).toBe('Riverside');
        expect(GeographicAreaService.getGeographicAreasFlexible).toHaveBeenCalledTimes(loads);
    });
});

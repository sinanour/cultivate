import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { VenueList } from '../VenueList';
import { VenueService } from '../../../services/api/venue.service';
import { GeocodingService } from '../../../services/geocoding.service';
import type { Venue } from '../../../types';

const permissions = vi.hoisted(() => ({ canEdit: true, role: 'ADMINISTRATOR' }));

vi.mock('react-leaflet', async () => {
    const { forwardRef, useImperativeHandle } = await import('react');
    const map = { on: vi.fn(), off: vi.fn(), setView: vi.fn(), panTo: vi.fn() };
    return {
        MapContainer: forwardRef(({ children }: any, _ref) => <div data-testid="map-container">{children}</div>),
        TileLayer: () => null,
        useMap: () => map,
        useMapEvents: () => map,
        // Clicking the mock marker stands in for dragging it to a fixed place.
        Marker: forwardRef(({ position, draggable, eventHandlers }: any, ref) => {
            useImperativeHandle(ref, () => ({ getLatLng: () => ({ lat: 50.12345678, lng: -120.5 }) }));
            return (
                <div
                    data-testid="marker"
                    data-position={JSON.stringify(position)}
                    data-draggable={String(draggable)}
                    onClick={() => eventHandlers?.dragend()}
                />
            );
        }),
    };
});

// Mock services
vi.mock('../../../services/api/venue.service');
vi.mock('../../../services/geocoding.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({
        canCreate: () => true,
        canEdit: () => permissions.canEdit,
        canDelete: () => true,
    }),
}));
vi.mock('../../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { id: 'user-1', email: 'test@example.com', role: permissions.role },
    }),
}));
vi.mock('../../../hooks/useNotification', () => ({
    useNotification: () => ({ showNotification: vi.fn() }),
}));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({
        selectedGeographicAreaId: null,
        setGeographicAreaFilter: vi.fn(),
        clearGeographicAreaFilter: vi.fn(),
    }),
}));

const TestWrapper = ({ children }: { children: React.ReactNode }) => {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false },
        },
    });

    return (
        <QueryClientProvider client={queryClient}>
            <BrowserRouter>
                {children}
            </BrowserRouter>
        </QueryClientProvider>
    );
};

const venue = (overrides: Partial<Venue>): Venue => ({
    id: 'venue-1',
    name: 'Community Center',
    address: '123 Main St',
    geographicAreaId: 'area-1',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    version: 1,
    ...overrides,
});

// Waits by label, then checks the role once: a role query examines the visibility of the whole table, which is too slow
// to repeat while waiting.
const findButton = async (name: string) => {
    await screen.findByLabelText(name);
    return screen.getByRole('button', { name });
};

describe('VenueList - Map Popover', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        permissions.canEdit = true;
        permissions.role = 'ADMINISTRATOR';
        vi.mocked(VenueService.getVenuesFlexible).mockResolvedValue({
            data: [
                venue({ latitude: 49.2827, longitude: -123.1207 }),
                venue({ id: 'venue-2', name: 'Local Hall' }),
            ],
            pagination: { page: 1, limit: 100, total: 2, totalPages: 1 },
        });
    });

    it('opens and closes a map centred on the venue from the location pin', async () => {
        const user = userEvent.setup();
        render(<TestWrapper><VenueList /></TestWrapper>);

        const pin = await findButton('Edit location of Community Center');
        expect(screen.queryByTestId('map-container')).toBeNull();

        await user.click(pin);
        const marker = await screen.findByTestId('marker');
        expect(JSON.parse(marker.getAttribute('data-position')!)).toEqual([49.2827, -123.1207]);

        await user.click(screen.getByRole('button', { name: 'Close map' }));
        expect(screen.queryByTestId('map-container')).toBeNull();
    });

    const openPopover = async () => {
        const user = userEvent.setup();
        render(<TestWrapper><VenueList /></TestWrapper>);
        await user.click(await findButton('Edit location of Community Center'));
        return user;
    };

    it('shows the address below the venue name', async () => {
        await openPopover();
        expect(within(screen.getByRole('dialog', { name: 'Community Center' })).getByText('123 Main St')).toBeInTheDocument();
    });

    it('does not repeat the address when it is already the title', async () => {
        permissions.canEdit = false;
        permissions.role = 'PII_RESTRICTED';
        const user = userEvent.setup();
        render(<TestWrapper><VenueList /></TestWrapper>);
        await user.click(await findButton('Show location of 123 Main St'));
        expect(within(screen.getByRole('dialog', { name: '123 Main St' })).getAllByText('123 Main St')).toHaveLength(1);
    });

    const updateButton = () => within(screen.getByRole('dialog', { name: 'Community Center' })).getByRole('button', { name: 'Update' });

    it('saves the location the pin was dragged to, then closes', async () => {
        vi.mocked(VenueService.updateVenue).mockResolvedValue(venue({}));
        const user = await openPopover();
        expect(updateButton()).toBeDisabled();

        await user.click(screen.getByTestId('marker'));
        expect(screen.getByLabelText('Latitude')).toHaveValue(50.123457);
        expect(screen.getByLabelText('Longitude')).toHaveValue(-120.5);

        await user.click(updateButton());
        expect(VenueService.updateVenue).toHaveBeenCalledWith('venue-1', { latitude: 50.123457, longitude: -120.5, version: 1 });
        await waitFor(() => expect(screen.queryByTestId('map-container')).toBeNull());
    });

    it('moves the pin to typed coordinates and rejects ones out of range', async () => {
        const user = await openPopover();
        const latitude = screen.getByLabelText('Latitude');

        await user.clear(latitude);
        expect(updateButton()).toBeDisabled();
        await user.type(latitude, '48.5');
        expect(JSON.parse(screen.getByTestId('marker').getAttribute('data-position')!)).toEqual([48.5, -123.1207]);
        expect(updateButton()).toBeEnabled();

        await user.clear(latitude);
        await user.type(latitude, '95');
        expect(screen.getByText('Must be between -90 and 90')).toBeInTheDocument();
        expect(updateButton()).toBeDisabled();
    });

    it('discards changes on cancel', async () => {
        const user = await openPopover();
        await user.click(screen.getByTestId('marker'));
        await user.click(within(screen.getByRole('dialog', { name: 'Community Center' })).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByTestId('map-container')).toBeNull();
        expect(VenueService.updateVenue).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Edit location of Community Center' }));
        expect(screen.getByLabelText('Latitude')).toHaveValue(49.2827);
    });

    it('keeps the popover and the edit when saving fails', async () => {
        vi.mocked(VenueService.updateVenue).mockRejectedValue(new Error('Version conflict'));
        const user = await openPopover();
        await user.click(screen.getByTestId('marker'));
        await user.click(updateButton());

        expect(await screen.findByText(/Version conflict/)).toBeInTheDocument();
        expect(screen.getByLabelText('Latitude')).toHaveValue(50.123457);
        expect(updateButton()).toBeEnabled();
    });

    it('is read-only for users who cannot edit', async () => {
        permissions.canEdit = false;
        const user = userEvent.setup();
        render(<TestWrapper><VenueList /></TestWrapper>);
        await user.click(await findButton('Show location of Community Center'));
        expect(screen.getByText('49.2827')).toBeInTheDocument();
        expect(screen.getByTestId('marker')).toHaveAttribute('data-draggable', 'false');
        expect(within(screen.getByRole('dialog', { name: 'Community Center' })).queryByRole('button', { name: 'Update' })).toBeNull();
    });

    it('clears the location when both coordinates are emptied', async () => {
        vi.mocked(VenueService.updateVenue).mockResolvedValue(venue({}));
        const user = await openPopover();

        await user.clear(screen.getByLabelText('Latitude'));
        expect(screen.getByText('Fill in both coordinates, or clear both')).toBeInTheDocument();
        expect(updateButton()).toBeDisabled();

        await user.clear(screen.getByLabelText('Longitude'));
        expect(screen.queryByTestId('marker')).toBeNull();
        await user.click(updateButton());
        expect(VenueService.updateVenue).toHaveBeenCalledWith('venue-1', { latitude: null, longitude: null, version: 1 });
    });

    describe('for a venue without a location', () => {
        const result = (displayName: string, latitude: number, longitude: number) => ({ displayName, latitude, longitude, address: {} });
        const dialog = () => within(screen.getByRole('dialog', { name: 'Local Hall' }));
        const openEmpty = async () => {
            const user = userEvent.setup();
            render(<TestWrapper><VenueList /></TestWrapper>);
            await user.click(await findButton('Edit location of Local Hall'));
            return user;
        };

        it('opens the same popover without geocoding by itself', async () => {
            await openEmpty();
            expect(screen.getByTestId('map-container')).toBeInTheDocument();
            expect(screen.queryByTestId('marker')).toBeNull();
            expect(screen.getByLabelText('Latitude')).toHaveValue(null);
            expect(GeocodingService.geocodeAddress).not.toHaveBeenCalled();
        });

        it('links to the address in Google Maps', async () => {
            await openEmpty();
            expect(dialog().getByRole('link', { name: /View in Google Maps/ })).toHaveAttribute(
                'href',
                'https://www.google.com/maps/search/?api=1&query=123%20Main%20St',
            );
        });

        it('fills in a single match on request and saves only on Update', async () => {
            vi.mocked(GeocodingService.geocodeAddress).mockResolvedValue([result('Hall', 10.5, 20.5)]);
            vi.mocked(VenueService.updateVenue).mockResolvedValue(venue({}));
            const user = await openEmpty();

            await user.click(dialog().getByRole('button', { name: 'Geocode Address' }));
            expect(GeocodingService.geocodeAddress).toHaveBeenCalledWith('123 Main St', 'area-1');
            expect(screen.getByLabelText('Latitude')).toHaveValue(10.5);
            expect(VenueService.updateVenue).not.toHaveBeenCalled();

            await user.click(dialog().getByRole('button', { name: 'Update' }));
            expect(VenueService.updateVenue).toHaveBeenCalledWith('venue-2', { latitude: 10.5, longitude: 20.5, version: 1 });
        });

        it('lets the user choose between several matches', async () => {
            vi.mocked(GeocodingService.geocodeAddress).mockResolvedValue([result('East', 1, 2), result('West', 3, 4)]);
            const user = await openEmpty();
            await user.click(dialog().getByRole('button', { name: 'Geocode Address' }));
            expect(screen.queryByTestId('marker')).toBeNull();

            await user.click(screen.getByRole('radio', { name: 'West' }));
            expect(JSON.parse(screen.getByTestId('marker').getAttribute('data-position')!)).toEqual([3, 4]);
        });

        it('explains when the address has no match', async () => {
            vi.mocked(GeocodingService.geocodeAddress).mockResolvedValue([]);
            const user = await openEmpty();
            await user.click(dialog().getByRole('button', { name: 'Geocode Address' }));
            expect(await screen.findByText(/could not be geocoded/)).toBeInTheDocument();
        });

        it('has nothing to open for users who cannot edit', async () => {
            permissions.canEdit = false;
            render(<TestWrapper><VenueList /></TestWrapper>);
            await screen.findByText('Local Hall');
            expect(screen.queryByRole('button', { name: /location of Local Hall/ })).toBeNull();
        });
    });
});

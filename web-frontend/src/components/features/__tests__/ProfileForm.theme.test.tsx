import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ProfileForm } from '../ProfileForm';
import { UserService } from '../../../services/api/user.service';
import type { User } from '../../../types';

const user: User = {
    id: 'user-1',
    displayName: 'Test User',
    email: 'user@example.com',
    role: 'EDITOR',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
};
const updateUser = vi.fn();

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ updateUser, logout: vi.fn() }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }));
vi.mock('../../../services/api/user.service', () => ({
    UserService: { updateCurrentUserProfile: vi.fn(), updateCurrentUserPreferences: vi.fn() },
}));

function renderForm() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const router = createMemoryRouter([
        { path: '/', element: <ProfileForm user={user} onSuccess={vi.fn()} onCancel={vi.fn()} /> },
    ]);
    return render(
        <QueryClientProvider client={client}>
            <RouterProvider router={router} />
        </QueryClientProvider>
    );
}

// The confirmation dialog has a Save Changes button too: the form's is the first
const save = () => screen.getAllByRole('button', { name: 'Save Changes' })[0];

describe('ProfileForm theme', () => {
    beforeEach(() => vi.clearAllMocks());

    it('shows System default for users who never chose a theme', () => {
        renderForm();
        expect(screen.getByRole('button', { name: 'System default' })).toHaveAttribute('aria-pressed', 'true');
        expect(save()).toBeDisabled();
    });

    it('enables Save Changes when the theme changes, and disables it again when changed back', () => {
        renderForm();
        fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
        expect(save()).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: 'System default' }));
        expect(save()).toBeDisabled();
    });

    it('saves only the theme without asking, as it keeps the undo', async () => {
        vi.mocked(UserService.updateCurrentUserPreferences).mockResolvedValue({ ...user, theme: 'DARK' });
        renderForm();

        fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
        fireEvent.click(save());

        await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ ...user, theme: 'DARK' }));
        expect(UserService.updateCurrentUserPreferences).toHaveBeenCalledWith({ theme: 'DARK' });
        expect(UserService.updateCurrentUserProfile).not.toHaveBeenCalled();
    });

    it('asks first when the account changes too, then saves both', async () => {
        vi.mocked(UserService.updateCurrentUserProfile).mockResolvedValue({ ...user, displayName: 'New Name' });
        vi.mocked(UserService.updateCurrentUserPreferences).mockResolvedValue({ ...user, displayName: 'New Name', theme: 'LIGHT' });
        renderForm();

        fireEvent.change(screen.getByPlaceholderText('Enter display name'), { target: { value: 'New Name' } });
        fireEvent.click(screen.getByRole('button', { name: 'Light' }));
        fireEvent.click(save());
        expect(UserService.updateCurrentUserPreferences).not.toHaveBeenCalled();

        await screen.findByText(/Changes to your account cannot be undone/);
        fireEvent.click(screen.getAllByRole('button', { name: 'Save Changes' })[1]);

        await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ ...user, displayName: 'New Name', theme: 'LIGHT' }));
        expect(UserService.updateCurrentUserProfile).toHaveBeenCalledWith({ displayName: 'New Name' });
        expect(UserService.updateCurrentUserPreferences).toHaveBeenCalledWith({ theme: 'LIGHT' });
    });
});

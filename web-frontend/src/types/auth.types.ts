export type UserRole = 'ADMINISTRATOR' | 'EDITOR' | 'READ_ONLY' | 'PII_RESTRICTED';

/** The colour scheme of the app. SYSTEM follows the device's light or dark setting. */
export type ThemePreference = 'SYSTEM' | 'LIGHT' | 'DARK';

export interface User {
    id: string;
    displayName?: string;
    email: string;
    role: UserRole;
    /** Missing from users stored by earlier versions of the app */
    theme?: ThemePreference;
    createdAt: string;
    updatedAt: string;
}

export interface AuthTokens {
    accessToken: string;
    refreshToken: string;
}

export interface LoginCredentials {
    email: string;
    password: string;
}

export interface AuthState {
    user: User | null;
    tokens: AuthTokens | null;
    isAuthenticated: boolean;
}

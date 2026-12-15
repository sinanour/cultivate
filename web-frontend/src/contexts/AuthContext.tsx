import type { ReactNode } from 'react';
import { createContext, useState, useEffect } from 'react';
import type { User, AuthTokens } from '../types';
import { AuthService } from '../services/auth/auth.service';
import { queryClient } from '../queryClient';

interface AuthContextType {
  user: User | null;
  tokens: AuthTokens | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  refreshToken: () => Promise<void>;
  updateUser: (user: User) => void;
}

export const AuthContext = createContext<AuthContextType | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [tokens, setTokens] = useState<AuthTokens | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Load tokens and user from localStorage on mount
    const storedTokens = AuthService.getStoredTokens();
    const storedUser = AuthService.getCurrentUser();

    if (storedTokens && storedUser) {
      // Check if access token is expired
      if (AuthService.isTokenExpired(storedTokens.accessToken)) {
        // Try to refresh token
        AuthService.refreshToken()
          .then(async (newTokens) => {
            setTokens(newTokens);
            // Fetch fresh user data to ensure displayName is current
            try {
              const freshUser = await AuthService.fetchCurrentUser();
              setUser(freshUser);
            } catch {
              // If fetch fails, use stored user
              setUser(storedUser);
            }
          })
          .catch(() => {
            // Refresh failed, clear everything
            AuthService.logout();
          })
          .finally(() => {
            setIsLoading(false);
          });
      } else {
        setTokens(storedTokens);
        setUser(storedUser);
        setIsLoading(false);
        // The stored user may be out of date, such as its theme after a change on another device: catch up quietly
        AuthService.fetchCurrentUser()
          .then((freshUser) => setUser((current) => (current ? freshUser : current)))
          .catch(() => {});
      }
    } else {
      setIsLoading(false);
    }
  }, []);

  const login = async (email: string, password: string) => {
    const { user: loggedInUser, tokens: authTokens } = await AuthService.login({
      email,
      password,
    });
    setUser(loggedInUser);
    setTokens(authTokens);
  };

  const logout = () => {
    // Clear localStorage and sessionStorage
    AuthService.logout();
    
    // Clear React Query cache to remove all user-specific cached data
    queryClient.clear();
    
    // Clear component state
    setUser(null);
    setTokens(null);

    // CRITICAL: Perform hard navigation to force complete page reload
    // This clears all JavaScript state and prevents mobile browsers from
    // preserving cached data across user sessions
    // Using window.location.href instead of React Router navigate()
    // ensures a full page reload and complete state reset
    window.location.href = '/login';
  };

  const refreshToken = async () => {
    const newTokens = await AuthService.refreshToken();
    setTokens(newTokens);
  };

  const updateUser = (updatedUser: User) => {
    setUser(updatedUser);
    // Also update localStorage so it persists across page reloads
    AuthService.storeUser(updatedUser);
  };

  const value = {
    user,
    tokens,
    isAuthenticated: !!tokens && !!user,
    isLoading,
    login,
    logout,
    refreshToken,
    updateUser,
  };

  // Don't render children until we've checked for stored auth
  if (isLoading) {
    return <div>Loading...</div>;
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

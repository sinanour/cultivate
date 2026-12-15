import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './contexts/AuthContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { router } from './routes';
import { queryClient } from './queryClient';
import { useAuth } from './hooks/useAuth';
import { useApplyTheme } from './hooks/useApplyTheme';

/** Shows the app in the signed-in user's theme, or the device's when no one is signed in */
function ThemeController() {
  const { user } = useAuth();
  useApplyTheme(user?.theme);
  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeController />
        <NotificationProvider>
          <RouterProvider router={router} />
        </NotificationProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;

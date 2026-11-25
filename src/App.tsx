import { useEffect, useState } from 'react';
import { LoginScreen } from './components/LoginScreen';
import { Homepage } from './components/Homepage';
import { ErrorBoundary } from './components/ErrorBoundary';

const THEME_STORAGE_KEY = 'tz_plabon_theme';
const MUTE_STORAGE_KEY = 'tz_plabon_muted';

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light') return false;
      if (saved === 'dark') return true;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });

  const [isMuted, setIsMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [isDark]);

  const handleToggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MUTE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  return (
    <ErrorBoundary>
      {!isAuthenticated ? (
        <LoginScreen
          onSuccess={() => setIsAuthenticated(true)}
          isDark={isDark}
          onToggleTheme={() => setIsDark((prev) => !prev)}
          isMuted={isMuted}
        />
      ) : (
        <Homepage
          isDark={isDark}
          onToggleTheme={() => setIsDark((prev) => !prev)}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
          onLogout={() => setIsAuthenticated(false)}
        />
      )}
    </ErrorBoundary>
  );
}

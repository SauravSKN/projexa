import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Profile, Role } from '../../../../packages/contracts';
import { LoadingState } from '../../components/ui';
import { api } from '../../services/api';

type SessionState =
  | { state: 'loading'; user: null }
  | { state: 'anonymous'; user: null }
  | { state: 'ready'; user: Profile };

interface SessionContextValue {
  current: SessionState;
  setUser: (user: Profile | null) => void;
  refresh: () => Promise<void>;
  hasAvatar: boolean;
  avatarVersion: number;
  setAvatarState: (hasAvatar: boolean) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function homePathFor(role: Role): string {
  return `/${role}/home`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<SessionState>({ state: 'loading', user: null });
  const [hasAvatar, setHasAvatar] = useState(false);
  const [avatarVersion, setAvatarVersion] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const user = await api.session();
      setCurrent({ state: 'ready', user });
      if (user.role === 'student' && !user.mustChangePassword) {
        api
          .getMyProfile()
          .then((res) => {
            setHasAvatar(Boolean(res.studentProfile?.hasAvatar));
            setAvatarVersion((v) => v + 1);
          })
          .catch(() => {
            setHasAvatar(false);
          });
      } else {
        setHasAvatar(false);
      }
    } catch {
      setCurrent({ state: 'anonymous', user: null });
      setHasAvatar(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setUser = useCallback((user: Profile | null) => {
    setCurrent(user ? { state: 'ready', user } : { state: 'anonymous', user: null });
    if (user?.role === 'student' && !user.mustChangePassword) {
      api
        .getMyProfile()
        .then((res) => {
          setHasAvatar(Boolean(res.studentProfile?.hasAvatar));
          setAvatarVersion((v) => v + 1);
        })
        .catch(() => {
          setHasAvatar(false);
        });
    } else {
      setHasAvatar(false);
    }
  }, []);

  const setAvatarState = useCallback((nextHasAvatar: boolean) => {
    setHasAvatar(nextHasAvatar);
    setAvatarVersion((v) => v + 1);
  }, []);

  return (
    <SessionContext.Provider value={{ current, setUser, refresh, hasAvatar, avatarVersion, setAvatarState }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { current } = useSession();
  const location = useLocation();

  if (current.state === 'loading') {
    return <LoadingState label="Verifying your session..." />;
  }
  if (current.state === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (current.user.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }
  if (current.user.role !== role) {
    return <Navigate to={homePathFor(current.user.role)} replace />;
  }
  return <>{children}</>;
}

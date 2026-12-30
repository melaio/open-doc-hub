// The signed-in user: API-AUTH-ME on load (undefined until it answers, null when signed out), API-AUTH-LOGIN, API-AUTH-LOGOUT.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as api from "./api";

interface SessionState {
  user: api.User | null | undefined;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<api.User | null | undefined>(undefined);
  useEffect(() => {
    api.me().then(setUser, () => setUser(null));
  }, []);
  const value = useMemo<SessionState>(() => ({
    user,
    async signIn(email, password) {
      setUser(await api.login(email, password));
    },
    async signOut() {
      await api.logout().catch(() => undefined);
      setUser(null);
    },
  }), [user]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

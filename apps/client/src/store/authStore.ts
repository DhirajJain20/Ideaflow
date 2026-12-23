import { create } from "zustand";
import type { User } from "../lib/api";

const LOCAL_TOKEN_KEY = "mirro_auth_token";
const SESSION_TOKEN_KEY = "mirro_session_token";

function readInitialToken(): { token: string | null; isOverride: boolean } {
  const sessionToken = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  if (sessionToken) {
    return { token: sessionToken, isOverride: true };
  }
  const localToken = window.localStorage.getItem(LOCAL_TOKEN_KEY);
  return { token: localToken, isOverride: false };
}

interface AuthState {
  token: string | null;
  user: User | null;
  isOverride: boolean;
  hydrated: boolean;
  getActiveToken: () => string | null;
  setAuth: (token: string, user: User) => void;
  setUser: (user: User | null) => void;
  setSessionOverrideToken: (token: string) => void;
  clearAuth: () => void;
  markHydrated: () => void;
}

const initial = readInitialToken();

export const useAuthStore = create<AuthState>((set) => ({
  token: initial.token,
  user: null,
  isOverride: initial.isOverride,
  hydrated: false,

  getActiveToken: () => {
    const sessionToken = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (sessionToken) return sessionToken;
    return window.localStorage.getItem(LOCAL_TOKEN_KEY);
  },

  setAuth: (token, user) => {
    // Explicit login/register replaces any tab-local override token.
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.setItem(LOCAL_TOKEN_KEY, token);
    set({ token, user, isOverride: false, hydrated: true });
  },

  setUser: (user) => {
    set({ user });
  },

  setSessionOverrideToken: (token) => {
    window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    set({ token, user: null, isOverride: true, hydrated: false });
  },

  clearAuth: () => {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(LOCAL_TOKEN_KEY);
    set({ token: null, user: null, isOverride: false, hydrated: true });
  },

  markHydrated: () => {
    set({ hydrated: true });
  },
}));

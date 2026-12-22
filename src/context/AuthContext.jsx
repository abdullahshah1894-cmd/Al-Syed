/* eslint-disable react-refresh/only-export-components -- the provider, its hook and shared helpers live together on purpose */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, TOKEN_KEY, USER_KEY, setSessionToken, setAccessToken, setOnAccessLocked } from "../services/api";

const AuthContext = createContext();

const readStored = () => {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const user = JSON.parse(localStorage.getItem(USER_KEY) || "null");
    return token && user ? { token, user } : { token: null, user: null };
  } catch {
    return { token: null, user: null };
  }
};

export const AuthProvider = ({ children }) => {
  // Nobody is logged in until the backend accepts a username and password
  const [session, setSession] = useState(() => {
    const stored = readStored();
    setSessionToken(stored.token);
    return stored;
  });
  const [access, setAccess] = useState({ checking: true, required: false, unlocked: false, error: "" });

  const checkAccess = useCallback(async () => {
    setAccess((prev) => ({ ...prev, checking: true, error: "" }));
    try {
      const status = await api.getAccessStatus();
      const required = Boolean(status.required);
      const unlocked = !required || Boolean(status.unlocked);
      if (!unlocked) setAccessToken(null);
      setAccess({ checking: false, required, unlocked, error: "" });
    } catch (err) {
      setAccess({
        checking: false,
        required: true,
        unlocked: false,
        error: err?.message || "Cannot reach server to verify access.",
      });
    }
  }, []);

  useEffect(() => {
    setOnAccessLocked(() => setAccess({ checking: false, required: true, unlocked: false, error: "" }));
    const id = setTimeout(checkAccess, 0);
    return () => {
      clearTimeout(id);
      setOnAccessLocked(null);
    };
  }, [checkAccess]);

  const unlockAccess = async (key) => {
    const res = await api.unlockApp(key);
    if (res?.accessToken) setAccessToken(res.accessToken);
    setAccess({ checking: false, required: Boolean(res?.required), unlocked: true, error: "" });
    return res;
  };

  const lockAccess = useCallback(() => {
    setAccessToken(null);
    setSessionToken(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      sessionStorage.removeItem("pos-draft-v1");
    } catch {
      // nothing stored
    }
    setSession({ token: null, user: null });
    setAccess((prev) => ({ checking: false, required: prev.required, unlocked: !prev.required, error: "" }));
  }, []);

  // Checks the username / password against the users table; throws with the server's message on failure
  const login = async (username, password) => {
    const { user, token } = await api.login({ username, password });
    const userData = {
      ...user,
      avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(user.username)}`,
    };
    setSessionToken(token);
    try {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(userData));
    } catch {
      // storage blocked: the session lasts until the tab is closed
    }
    setSession({ token, user: userData });
    return userData;
  };

  const logout = () => {
    setSessionToken(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      // An unfinished POS cart must not carry over to the next person who logs in
      sessionStorage.removeItem("pos-draft-v1");
    } catch {
      // nothing stored
    }
    setSession({ token: null, user: null });
    // Re-lock the Access Key gate on logout so nobody else can use the browser later
    if (access.required) {
      setAccessToken(null);
      setAccess({ checking: false, required: true, unlocked: false, error: "" });
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user: session.user,
        token: session.token,
        login,
        logout,
        isAdmin: session.user?.role === "admin",
        accessChecking: access.checking,
        accessRequired: access.required,
        accessUnlocked: access.unlocked,
        accessError: access.error,
        unlockAccess,
        lockAccess,
        retryAccessCheck: checkAccess,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

'use client';

import { useEffect, useState } from 'react';
import { AuthView } from '@/components/AuthView';
import { ChatApp } from '@/components/ChatApp';
import { api } from '@/lib/api';
import type { PublicUser } from '@/lib/types';

const TOKEN_STORAGE_KEY = 'pulsechat_token';

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const saved = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!saved) {
      setChecking(false);
      return;
    }

    api
      .me(saved)
      .then((res) => {
        setToken(saved);
        setUser(res.user);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      })
      .finally(() => {
        setChecking(false);
      });
  }, []);

  function handleAuthSuccess(newToken: string, newUser: PublicUser) {
    localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b0f19] text-slate-400 text-sm">
        Loading PulseChat...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onSuccess={handleAuthSuccess} />;
  }

  return (
    <ChatApp
      token={token}
      user={user}
      onUserUpdated={setUser}
      onLogout={handleLogout}
    />
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { AdminPortal } from '@/components/AdminPortal';
import { AuthView } from '@/components/AuthView';
import { api } from '@/lib/api';
import type { PublicUser } from '@/lib/types';

const TOKEN_STORAGE_KEY = 'pulsechat_token';

export default function AdminPage() {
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
        Loading Admin Portal...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onSuccess={handleAuthSuccess} />;
  }

  if (user.role !== 'admin') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b0f19] p-5">
        <div className="max-w-sm w-full rounded-2xl border border-white/10 bg-[#111827] p-7 text-center">
          <div className="h-12 w-12 rounded-2xl bg-red-500/15 text-red-400 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-white mb-1">Admin Access Required</h1>
          <p className="text-xs text-slate-400 mb-5">
            Your account (@{user.username}) does not have administrator privileges.
          </p>
          <div className="flex items-center justify-center gap-2">
            <Link
              href="/"
              className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
            >
              Back to Chat
            </Link>
            <button
              onClick={handleLogout}
              className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/10 cursor-pointer"
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <AdminPortal token={token} currentUser={user} onLogout={handleLogout} />;
}

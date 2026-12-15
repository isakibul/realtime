'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Hash,
  KeyRound,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import {
  AVATAR_COLORS,
  type AdminRoom,
  type AdminStats,
  type AdminUser,
  type PublicUser,
  type UserRole,
} from '@/lib/types';

interface AdminPortalProps {
  token: string;
  currentUser: PublicUser;
  onLogout: () => void;
}

function getInitials(name: string) {
  return (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function AdminPortal({
  token,
  currentUser,
  onLogout,
}: AdminPortalProps) {
  const [tab, setTab] = useState<'users' | 'rooms'>('users');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [rooms, setRooms] = useState<AdminRoom[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Create user modal state
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [newColor, setNewColor] = useState(AVATAR_COLORS[0]);
  const [submitting, setSubmitting] = useState(false);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');

  const loadAll = useCallback(
    async (query = '') => {
      setLoading(true);
      try {
        const [statsRes, usersRes, roomsRes] = await Promise.all([
          api.admin.getStats(token),
          api.admin.listUsers(token, query),
          api.admin.listRooms(token),
        ]);
        setStats(statsRes.stats);
        setUsers(usersRes.users);
        setRooms(roomsRes.rooms);
      } catch (err) {
        setBanner({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to load admin data',
        });
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      loadAll(search);
    }, 180);
    return () => clearTimeout(timer);
  }, [search, loadAll]);

  function notify(type: 'ok' | 'err', text: string) {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 4000);
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.admin.createUser(token, {
        username: newUsername,
        email: newEmail,
        displayName: newDisplayName || newUsername,
        password: newPassword,
        role: newRole,
        avatarColor: newColor,
      });
      setUsers((prev) => [res.user, ...prev]);
      setShowCreateUser(false);
      setNewUsername('');
      setNewEmail('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('user');
      notify('ok', `Created user @${res.user.username}`);
      loadAll(search);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleRole(target: AdminUser) {
    const nextRole: UserRole = target.role === 'admin' ? 'user' : 'admin';
    try {
      await api.admin.updateUser(token, target.id, { role: nextRole });
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, role: nextRole } : u))
      );
      notify(
        'ok',
        nextRole === 'admin'
          ? `Promoted @${target.username} to Admin`
          : `Demoted @${target.username} to User`
      );
      loadAll(search);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update role');
    }
  }

  async function handleToggleBan(target: AdminUser) {
    const nextBanned = !target.isBanned;
    try {
      await api.admin.updateUser(token, target.id, { isBanned: nextBanned });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, isBanned: nextBanned, isOnline: nextBanned ? false : u.isOnline }
            : u
        )
      );
      notify(
        'ok',
        nextBanned
          ? `Suspended @${target.username}`
          : `Unbanned @${target.username}`
      );
      loadAll(search);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update status');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setSubmitting(true);
    try {
      await api.admin.updateUser(token, resetTarget.id, {
        newPassword: resetPasswordValue,
      });
      notify('ok', `Password reset for @${resetTarget.username}`);
      setResetTarget(null);
      setResetPasswordValue('');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteUser(target: AdminUser) {
    if (
      !window.confirm(
        `Delete user @${target.username}? All their messages will be permanently removed.`
      )
    ) {
      return;
    }

    try {
      await api.admin.deleteUser(token, target.id);
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      notify('ok', `Deleted user @${target.username}`);
      loadAll(search);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to delete user');
    }
  }

  async function handleDeleteRoom(room: AdminRoom) {
    if (
      !window.confirm(
        `Delete room "${room.name}"? All messages in this room will be permanently removed.`
      )
    ) {
      return;
    }

    try {
      await api.admin.deleteRoom(token, room.id);
      setRooms((prev) => prev.filter((r) => r.id !== room.id));
      notify('ok', `Deleted room "${room.name}"`);
      loadAll(search);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to delete room');
    }
  }

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#111827]/90 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-5 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Chat
            </Link>
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center text-white shadow-md shadow-indigo-500/30">
                <Shield className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-white leading-tight">
                  PulseChat Admin
                </h1>
                <p className="text-[11px] text-slate-400">
                  Signed in as @{currentUser.username}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => loadAll(search)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 transition cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6 space-y-6">
        {banner && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between ${
              banner.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300'
            }`}
          >
            <span>{banner.text}</span>
            <button onClick={() => setBanner(null)} className="cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Stats Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-white/10 bg-[#111827] p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
              <span>Total Users</span>
              <Users className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {stats?.totalUsers ?? '—'}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {stats ? `${stats.adminCount} admin · ${stats.bannedCount} suspended` : 'Loading...'}
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#111827] p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
              <span>Online Now</span>
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-emerald-300">
              {stats?.onlineUsers ?? '—'}
            </div>
            <p className="mt-1 text-xs text-slate-400">Active WebSocket sessions</p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#111827] p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
              <span>Rooms &amp; DMs</span>
              <Hash className="h-4 w-4 text-violet-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {stats?.totalRooms ?? '—'}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {stats ? `${stats.publicRooms} channels · ${stats.directRooms} DMs` : 'Loading...'}
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#111827] p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
              <span>Total Messages</span>
              <MessageSquare className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {stats?.totalMessages ?? '—'}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {stats ? `${stats.messages24h} in last 24h` : 'Loading...'}
            </p>
          </div>
        </section>

        {/* Tabs & Toolbar */}
        <section className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
          <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 rounded-xl bg-[#0b0f19] p-1 border border-white/5 w-fit">
              <button
                onClick={() => setTab('users')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  tab === 'users'
                    ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Users ({users.length})
              </button>
              <button
                onClick={() => setTab('rooms')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  tab === 'rooms'
                    ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Hash className="h-3.5 w-3.5" />
                Rooms ({rooms.length})
              </button>
            </div>

            {tab === 'users' && (
              <div className="flex items-center gap-2.5">
                <div className="relative flex-1 sm:w-64">
                  <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search username, email..."
                    className="w-full rounded-xl border border-white/10 bg-[#0b0f19] pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  onClick={() => setShowCreateUser(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-3.5 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-500/20 hover:brightness-110 transition cursor-pointer shrink-0"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add User
                </button>
              </div>
            )}
          </div>

          {tab === 'users' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0b0f19]/40">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Messages</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-sm">
                  {users.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    return (
                      <tr key={u.id} className="hover:bg-white/[0.02] transition">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div
                              style={{ backgroundColor: u.avatarColor }}
                              className="h-9 w-9 rounded-xl flex items-center justify-center text-xs font-bold text-white shrink-0"
                            >
                              {getInitials(u.displayName)}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-white flex items-center gap-1.5">
                                <span className="truncate">{u.displayName}</span>
                                {isSelf && (
                                  <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-400 truncate">
                                @{u.username} · {u.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              u.role === 'admin'
                                ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/30'
                                : 'bg-white/5 text-slate-300 border border-white/10'
                            }`}
                          >
                            {u.role === 'admin' && <Shield className="h-3 w-3" />}
                            {u.role === 'admin' ? 'Admin' : 'User'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          {u.isBanned ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-semibold text-red-300">
                              <Ban className="h-3 w-3" />
                              Suspended
                            </span>
                          ) : u.isOnline ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              Online
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-0.5 text-xs font-medium text-slate-400">
                              <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                              Offline
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-300">
                          {u.messageCount}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-400">
                          {formatDate(u.createdAt)}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => {
                                setResetTarget(u);
                                setResetPasswordValue('');
                              }}
                              title="Reset password"
                              className="h-8 w-8 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>

                            {!isSelf && (
                              <>
                                <button
                                  onClick={() => handleToggleRole(u)}
                                  title={
                                    u.role === 'admin'
                                      ? 'Demote to User'
                                      : 'Promote to Admin'
                                  }
                                  className="h-8 w-8 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-indigo-300 hover:bg-indigo-500/20 cursor-pointer"
                                >
                                  {u.role === 'admin' ? (
                                    <ShieldOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Shield className="h-3.5 w-3.5" />
                                  )}
                                </button>

                                <button
                                  onClick={() => handleToggleBan(u)}
                                  title={u.isBanned ? 'Unban user' : 'Suspend user'}
                                  className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                                    u.isBanned
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                      : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                                  }`}
                                >
                                  {u.isBanned ? (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  ) : (
                                    <Ban className="h-3.5 w-3.5" />
                                  )}
                                </button>

                                <button
                                  onClick={() => handleDeleteUser(u)}
                                  title="Delete user"
                                  className="h-8 w-8 rounded-lg border border-red-500/25 bg-red-500/10 flex items-center justify-center text-red-300 hover:bg-red-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0b0f19]/40">
                    <th className="py-3 px-4">Room</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Members</th>
                    <th className="py-3 px-4">Messages</th>
                    <th className="py-3 px-4">Created</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-sm">
                  {rooms.map((room) => (
                    <tr key={room.id} className="hover:bg-white/[0.02] transition">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-white">
                          {room.isDirect ? room.name : `#${room.name}`}
                        </div>
                        {room.description && (
                          <div className="text-xs text-slate-400 truncate max-w-md">
                            {room.description}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            room.isDirect
                              ? 'bg-violet-500/15 text-violet-300'
                              : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {room.isDirect ? 'Direct' : 'Channel'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-slate-300">
                        {room.memberCount}
                      </td>
                      <td className="py-3.5 px-4 text-slate-300">
                        {room.messageCount}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-400">
                        {formatDate(room.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          onClick={() => handleDeleteRoom(room)}
                          title="Delete room"
                          className="h-8 w-8 rounded-lg border border-red-500/25 bg-red-500/10 inline-flex items-center justify-center text-red-300 hover:bg-red-500/20 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Create User Modal */}
      {showCreateUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                  <Plus className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">Create User</h2>
                  <p className="text-xs text-slate-400">
                    Add a new user or admin account
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowCreateUser(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white/5 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="johndoe"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="John Doe"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="john@example.com"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 6 chars"
                    className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                    Role
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                  Avatar Color
                </label>
                <div className="flex items-center gap-2">
                  {AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setNewColor(color)}
                      style={{ backgroundColor: color }}
                      className={`h-7 w-7 rounded-lg transition cursor-pointer ${
                        newColor === color
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#111827]'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Creating...' : 'Create Account'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#111827] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-white">Reset Password</h2>
                <p className="text-xs text-slate-400">
                  Set a new password for @{resetTarget.username}
                </p>
              </div>
              <button
                onClick={() => setResetTarget(null)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white/5 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0f19] px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Updating...' : 'Reset Password'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

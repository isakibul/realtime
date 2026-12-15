'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import Link from 'next/link';
import {
  Hash,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Send,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { api, SOCKET_URL } from '@/lib/api';
import type { ChatMessageDTO, PublicUser, RoomSummary } from '@/lib/types';
import { CreateRoomModal } from './CreateRoomModal';
import { ProfileModal } from './ProfileModal';

interface ChatAppProps {
  token: string;
  user: PublicUser;
  onUserUpdated: (user: PublicUser) => void;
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

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChatApp({
  token,
  user,
  onUserUpdated,
  onLogout,
}: ChatAppProps) {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [sidebarTab, setSidebarTab] = useState<'chats' | 'people'>('chats');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [connected, setConnected] = useState(false);

  const [draft, setDraft] = useState('');
  const [typingMap, setTypingMap] = useState<Record<string, string>>({});
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeRoomIdRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  const publicRooms = useMemo(
    () => rooms.filter((r) => !r.isDirect),
    [rooms]
  );

  const directRooms = useMemo(
    () => rooms.filter((r) => r.isDirect),
    [rooms]
  );

  const loadRooms = useCallback(async () => {
    const res = await api.listRooms(token);
    setRooms(res.rooms);
    setActiveRoomId((prev) => prev || res.rooms[0]?.id || null);
  }, [token]);

  const loadUsers = useCallback(
    async (search = '') => {
      const res = await api.listUsers(token, search);
      setUsers(res.users);
    },
    [token]
  );

  useEffect(() => {
    loadRooms().catch(console.error);
    loadUsers().catch(console.error);
  }, [loadRooms, loadUsers]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadUsers(peopleSearch).catch(console.error);
    }, 200);
    return () => clearTimeout(timer);
  }, [peopleSearch, loadUsers]);

  // Socket.IO lifecycle
  useEffect(() => {
    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      if (activeRoomIdRef.current) {
        socket.emit('join-room', { roomId: activeRoomIdRef.current });
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('presence-update', ({ onlineUserIds }: { onlineUserIds: string[] }) => {
      setOnlineIds(new Set(onlineUserIds));
    });

    socket.on('receive-message', (msg: ChatMessageDTO) => {
      if (msg.roomId === activeRoomIdRef.current) {
        setMessages((prev) =>
          prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
        );
      }

      setRooms((prev) =>
        prev.map((r) =>
          r.id === msg.roomId
            ? {
                ...r,
                lastMessage: {
                  text: msg.text,
                  senderName: msg.senderName,
                  createdAt: msg.createdAt,
                },
              }
            : r
        )
      );
    });

    socket.on(
      'user-typing',
      ({
        roomId,
        userId,
        displayName,
      }: {
        roomId: string;
        userId: string;
        displayName: string;
      }) => {
        if (roomId !== activeRoomIdRef.current || userId === user.id) return;
        setTypingMap((prev) => ({ ...prev, [userId]: displayName }));
      }
    );

    socket.on(
      'user-stop-typing',
      ({ roomId, userId }: { roomId: string; userId: string }) => {
        if (roomId !== activeRoomIdRef.current) return;
        setTypingMap((prev) => {
          if (!(userId in prev)) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
      }
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, user.id]);

  // Load room history & join socket channel when activeRoomId changes
  useEffect(() => {
    if (!activeRoomId) return;
    let cancelled = false;

    setLoadingMessages(true);
    setTypingMap({});

    api
      .getMessages(token, activeRoomId)
      .then((res) => {
        if (!cancelled) setMessages(res.messages);
      })
      .catch(console.error)
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    socketRef.current?.emit('join-room', { roomId: activeRoomId });

    return () => {
      cancelled = true;
    };
  }, [activeRoomId, token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function handleDraftChange(val: string) {
    setDraft(val);
    if (!activeRoomId || !socketRef.current) return;

    if (!isTypingRef.current && val.trim()) {
      isTypingRef.current = true;
      socketRef.current.emit('typing', { roomId: activeRoomId });
    }

    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      if (isTypingRef.current && activeRoomId) {
        isTypingRef.current = false;
        socketRef.current?.emit('stop-typing', { roomId: activeRoomId });
      }
    }, 1400);
  }

  function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeRoomId || !socketRef.current) return;

    socketRef.current.emit('send-message', { roomId: activeRoomId, text });
    setDraft('');

    if (isTypingRef.current) {
      isTypingRef.current = false;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      socketRef.current.emit('stop-typing', { roomId: activeRoomId });
    }
  }

  async function handleStartDm(targetUser: PublicUser) {
    try {
      const res = await api.openDm(token, targetUser.id);
      setRooms((prev) =>
        prev.some((r) => r.id === res.room.id) ? prev : [...prev, res.room]
      );
      setActiveRoomId(res.room.id);
      setSidebarTab('chats');
      setSidebarOpen(false);
    } catch (err) {
      console.error(err);
    }
  }

  const typingNames = Object.values(typingMap);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#0b0f19] text-slate-100">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-20 bg-black/60 md:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-72 bg-[#111827] border-r border-white/10 flex flex-col transition-transform duration-200 md:static md:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="h-16 px-4 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center text-white shadow-md shadow-indigo-500/30">
              <MessageSquare className="h-4 w-4" />
            </div>
            <span className="font-bold tracking-tight text-white">PulseChat</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                connected
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {connected ? 'Live' : 'Offline'}
            </span>
            <button
              onClick={() => setSidebarOpen(false)}
              className="md:hidden h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white/5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sidebar Tabs */}
        <div className="p-3 pb-2">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#0b0f19] p-1 border border-white/5">
            <button
              onClick={() => setSidebarTab('chats')}
              className={`py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                sidebarTab === 'chats'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Chats
            </button>
            <button
              onClick={() => setSidebarTab('people')}
              className={`py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                sidebarTab === 'people'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              People ({users.length})
            </button>
          </div>
        </div>

        {/* Sidebar Body */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
          {sidebarTab === 'chats' ? (
            <>
              {/* Channels */}
              <div>
                <div className="flex items-center justify-between px-2 mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Channels
                  </span>
                  <button
                    onClick={() => setShowCreateRoomModal(true)}
                    title="Create channel"
                    className="h-6 w-6 rounded-md flex items-center justify-center text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-0.5">
                  {publicRooms.map((room) => {
                    const isActive = room.id === activeRoomId;
                    return (
                      <button
                        key={room.id}
                        onClick={() => {
                          setActiveRoomId(room.id);
                          setSidebarOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                          isActive
                            ? 'bg-indigo-500/20 text-indigo-100'
                            : 'text-slate-300 hover:bg-white/5'
                        }`}
                      >
                        <Hash
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-indigo-400' : 'text-slate-500'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">
                            {room.name}
                          </div>
                          {room.lastMessage && (
                            <div className="text-[11px] text-slate-400 truncate">
                              {room.lastMessage.senderName}: {room.lastMessage.text}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Direct Messages */}
              <div>
                <div className="flex items-center justify-between px-2 mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Direct Messages
                  </span>
                  <button
                    onClick={() => setSidebarTab('people')}
                    title="New direct message"
                    className="h-6 w-6 rounded-md flex items-center justify-center text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                {directRooms.length === 0 ? (
                  <p className="px-2 text-xs text-slate-500">
                    No direct messages yet. Pick someone in People to chat.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {directRooms.map((room) => {
                      const isActive = room.id === activeRoomId;
                      const peer = room.otherUser;
                      const peerOnline = peer ? onlineIds.has(peer.id) : false;
                      return (
                        <button
                          key={room.id}
                          onClick={() => {
                            setActiveRoomId(room.id);
                            setSidebarOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                            isActive
                              ? 'bg-indigo-500/20 text-indigo-100'
                              : 'text-slate-300 hover:bg-white/5'
                          }`}
                        >
                          <div className="relative shrink-0">
                            <div
                              style={{
                                backgroundColor: peer?.avatarColor || '#6366f1',
                              }}
                              className="h-8 w-8 rounded-lg flex items-center justify-center text-xs font-bold text-white"
                            >
                              {getInitials(room.name)}
                            </div>
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111827] ${
                                peerOnline ? 'bg-emerald-400' : 'bg-slate-500'
                              }`}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate">
                              {room.name}
                            </div>
                            {room.lastMessage && (
                              <div className="text-[11px] text-slate-400 truncate">
                                {room.lastMessage.text}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={peopleSearch}
                  onChange={(e) => setPeopleSearch(e.target.value)}
                  placeholder="Search people..."
                  className="w-full rounded-xl border border-white/10 bg-[#0b0f19] pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                {users.map((u) => {
                  const isSelf = u.id === user.id;
                  const isOnline = onlineIds.has(u.id) || u.isOnline;
                  return (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-2.5 px-2 py-2 rounded-xl hover:bg-white/5 transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative shrink-0">
                          <div
                            style={{ backgroundColor: u.avatarColor }}
                            className="h-8 w-8 rounded-lg flex items-center justify-center text-xs font-bold text-white"
                          >
                            {getInitials(u.displayName)}
                          </div>
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111827] ${
                              isOnline ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {u.displayName}
                            {isSelf && (
                              <span className="ml-1.5 text-[10px] text-indigo-300">
                                (You)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            @{u.username}
                          </div>
                        </div>
                      </div>
                      {!isSelf && (
                        <button
                          onClick={() => handleStartDm(u)}
                          className="shrink-0 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/35 transition cursor-pointer"
                        >
                          Chat
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* User Footer */}
        <div className="p-3 border-t border-white/10 bg-[#0b0f19]/50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={{ backgroundColor: user.avatarColor }}
              className="h-9 w-9 rounded-xl flex items-center justify-center text-xs font-bold text-white shrink-0"
            >
              {getInitials(user.displayName)}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">
                {user.displayName}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                @{user.username}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {user.role === 'admin' && (
              <Link
                href="/admin"
                title="Admin Portal"
                className="h-8 w-8 rounded-lg flex items-center justify-center text-indigo-300 bg-indigo-500/15 hover:bg-indigo-500/30 transition"
              >
                <Shield className="h-4 w-4" />
              </Link>
            )}
            <button
              onClick={() => setShowProfileModal(true)}
              title="Account settings"
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              onClick={onLogout}
              title="Sign out"
              className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Chat Panel */}
      <main className="flex-1 flex flex-col min-w-0 bg-[radial-gradient(circle_at_85%_10%,rgba(99,102,241,0.08),transparent_40%)]">
        {/* Header */}
        <header className="h-16 px-5 border-b border-white/10 bg-[#0b0f19]/80 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="md:hidden h-9 w-9 rounded-lg flex items-center justify-center text-slate-300 hover:bg-white/5"
            >
              <Menu className="h-5 w-5" />
            </button>

            {activeRoom ? (
              <div className="flex items-center gap-2.5 min-w-0">
                {activeRoom.isDirect ? (
                  <div
                    style={{
                      backgroundColor:
                        activeRoom.otherUser?.avatarColor || '#6366f1',
                    }}
                    className="h-9 w-9 rounded-xl flex items-center justify-center text-xs font-bold text-white shrink-0"
                  >
                    {getInitials(activeRoom.name)}
                  </div>
                ) : (
                  <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center shrink-0">
                    <Hash className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">
                    {activeRoom.name}
                  </h2>
                  <p className="text-xs text-slate-400 truncate">
                    {activeRoom.isDirect
                      ? activeRoom.otherUser &&
                        onlineIds.has(activeRoom.otherUser.id)
                        ? 'Online now'
                        : `@${activeRoom.otherUser?.username || 'user'} · Offline`
                      : activeRoom.description || 'Public channel'}
                  </p>
                </div>
              </div>
            ) : (
              <h2 className="text-sm font-semibold text-slate-400">
                Select a conversation
              </h2>
            )}
          </div>
        </header>

        {/* Messages */}
        <section className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
          {loadingMessages ? (
            <div className="h-full flex items-center justify-center text-sm text-slate-400">
              Loading conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xs mx-auto">
              <div className="h-14 w-14 rounded-2xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center mb-3">
                <MessageSquare className="h-6 w-6" />
              </div>
              <h3 className="text-base font-semibold text-white mb-1">
                {activeRoom ? `Welcome to ${activeRoom.name}` : 'No room selected'}
              </h3>
              <p className="text-xs text-slate-400">
                No messages yet. Say hello to kick off the conversation!
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isOwn = msg.senderId === user.id;
              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2.5 max-w-[78%] ${
                    isOwn ? 'ml-auto flex-row-reverse' : 'mr-auto'
                  }`}
                >
                  {!isOwn && (
                    <div
                      style={{ backgroundColor: msg.senderColor }}
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                    >
                      {getInitials(msg.senderName)}
                    </div>
                  )}
                  <div
                    className={`flex flex-col gap-1 min-w-0 ${
                      isOwn ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div className="flex items-center gap-2 px-1 text-[11px]">
                      {!isOwn && (
                        <span className="font-semibold text-slate-300">
                          {msg.senderName}
                        </span>
                      )}
                      <span className="text-slate-500">
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>
                    <div
                      className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed break-words whitespace-pre-wrap ${
                        isOwn
                          ? 'bg-gradient-to-br from-indigo-500 to-violet-500 text-white rounded-br-sm shadow-md shadow-indigo-500/20'
                          : 'bg-[#1a2234] border border-white/10 text-slate-100 rounded-bl-sm'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </section>

        {/* Typing indicator */}
        {typingNames.length > 0 && (
          <div className="px-6 pb-2 text-xs text-indigo-300 flex items-center gap-2">
            <span className="inline-flex gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce" />
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce [animation-delay:300ms]" />
            </span>
            <span>
              {typingNames.length === 1
                ? `${typingNames[0]} is typing...`
                : `${typingNames.join(', ')} are typing...`}
            </span>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSendMessage}
          className="px-5 pb-5 pt-3 flex items-center gap-2.5 shrink-0"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            disabled={!activeRoom}
            placeholder={
              activeRoom
                ? `Message ${activeRoom.isDirect ? activeRoom.name : `#${activeRoom.name}`}...`
                : 'Select a room to chat...'
            }
            className="flex-1 rounded-2xl border border-white/10 bg-[#111827] px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!activeRoom || !draft.trim()}
            className="h-11 w-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white flex items-center justify-center shadow-lg shadow-indigo-500/25 hover:brightness-110 disabled:opacity-40 transition cursor-pointer shrink-0"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </main>

      {showProfileModal && (
        <ProfileModal
          token={token}
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => {
            onUserUpdated(updated);
            loadUsers(peopleSearch).catch(console.error);
          }}
        />
      )}

      {showCreateRoomModal && (
        <CreateRoomModal
          token={token}
          onClose={() => setShowCreateRoomModal(false)}
          onCreated={(room) => {
            setRooms((prev) => [room, ...prev]);
            setActiveRoomId(room.id);
          }}
        />
      )}
    </div>
  );
}

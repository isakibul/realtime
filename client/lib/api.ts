import type {
  AdminRoom,
  AdminStats,
  AdminUser,
  ChatMessageDTO,
  PublicUser,
  RoomSummary,
  UserRole,
} from './types';

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || API_URL;

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  return data as T;
}

export const api = {
  register(body: {
    username: string;
    email: string;
    displayName?: string;
    password: string;
    avatarColor?: string;
  }) {
    return request<{ token: string; user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: { identifier: string; password: string }) {
    return request<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  me(token: string) {
    return request<{ user: PublicUser }>('/api/auth/me', {}, token);
  },

  listUsers(token: string, search = '') {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    return request<{ users: PublicUser[] }>(`/api/users${qs}`, {}, token);
  },

  updateProfile(
    token: string,
    body: { displayName?: string; bio?: string; avatarColor?: string }
  ) {
    return request<{ user: PublicUser }>(
      '/api/users/me',
      { method: 'PATCH', body: JSON.stringify(body) },
      token
    );
  },

  changePassword(
    token: string,
    body: { currentPassword: string; newPassword: string }
  ) {
    return request<{ message: string }>(
      '/api/users/me/password',
      { method: 'PATCH', body: JSON.stringify(body) },
      token
    );
  },

  listRooms(token: string) {
    return request<{ rooms: RoomSummary[] }>('/api/rooms', {}, token);
  },

  createRoom(token: string, body: { name: string; description?: string }) {
    return request<{ room: RoomSummary }>(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify(body) },
      token
    );
  },

  openDm(token: string, targetUserId: string) {
    return request<{ room: RoomSummary }>(
      '/api/rooms/dm',
      { method: 'POST', body: JSON.stringify({ targetUserId }) },
      token
    );
  },

  getMessages(token: string, roomId: string) {
    return request<{ messages: ChatMessageDTO[] }>(
      `/api/rooms/${roomId}/messages`,
      {},
      token
    );
  },

  admin: {
    getStats(token: string) {
      return request<{ stats: AdminStats }>('/api/admin/stats', {}, token);
    },

    listUsers(token: string, search = '') {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      return request<{ users: AdminUser[] }>(`/api/admin/users${qs}`, {}, token);
    },

    createUser(
      token: string,
      body: {
        username: string;
        email: string;
        displayName?: string;
        password: string;
        role: UserRole;
        avatarColor?: string;
      }
    ) {
      return request<{ user: AdminUser }>(
        '/api/admin/users',
        { method: 'POST', body: JSON.stringify(body) },
        token
      );
    },

    updateUser(
      token: string,
      userId: string,
      body: {
        displayName?: string;
        role?: UserRole;
        isBanned?: boolean;
        newPassword?: string;
      }
    ) {
      return request<{ user: PublicUser }>(
        `/api/admin/users/${userId}`,
        { method: 'PATCH', body: JSON.stringify(body) },
        token
      );
    },

    deleteUser(token: string, userId: string) {
      return request<{ deleted: boolean; id: string }>(
        `/api/admin/users/${userId}`,
        { method: 'DELETE' },
        token
      );
    },

    listRooms(token: string) {
      return request<{ rooms: AdminRoom[] }>('/api/admin/rooms', {}, token);
    },

    deleteRoom(token: string, roomId: string) {
      return request<{ deleted: boolean; id: string }>(
        `/api/admin/rooms/${roomId}`,
        { method: 'DELETE' },
        token
      );
    },
  },
};

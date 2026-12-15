export type UserRole = 'admin' | 'user';

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  bio: string;
  avatarColor: string;
  role: UserRole;
  isBanned: boolean;
  createdAt: string;
  isOnline?: boolean;
}

export interface AdminUser extends PublicUser {
  messageCount: number;
}

export interface AdminStats {
  totalUsers: number;
  adminCount: number;
  bannedCount: number;
  onlineUsers: number;
  totalRooms: number;
  publicRooms: number;
  directRooms: number;
  totalMessages: number;
  messages24h: number;
}

export interface AdminRoom {
  id: string;
  name: string;
  description: string;
  isDirect: boolean;
  creatorUsername: string | null;
  memberCount: number;
  messageCount: number;
  createdAt: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  description: string;
  isDirect: boolean;
  createdBy: string | null;
  createdAt: string;
  memberCount: number;
  otherUser?: PublicUser | null;
  lastMessage?: {
    text: string;
    senderName: string;
    createdAt: string;
  } | null;
}

export interface ChatMessageDTO {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderColor: string;
  text: string;
  createdAt: string;
}

export const AVATAR_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#3b82f6',
];

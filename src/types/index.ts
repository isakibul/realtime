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

export interface JwtPayload {
  userId: string;
  username: string;
  role: UserRole;
}

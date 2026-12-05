export interface UserAccount {
  id: number;
  uid: string;
  email: string;
  fullName?: string | null;
  age: number;
  role: string;
  status: string;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  privacyConsentAt?: string | null;
  createdAt?: string;
}

export interface StudentProfile {
  id?: number;
  userId: number;
  displayName: string;
  age: number | null;
  gender?: string | null;
  location?: string | null;
  course: string | null;
  yearOfStudy: number | null;
  avatarUrl: string;
  bio: string;
  interests: string[];
  preferredConnections: string[];
  additionalPhotos: string[];
  photos?: string[];
  showAge?: boolean;
  showGender?: boolean;
  showLocation?: boolean;
  showCourse?: boolean;
  showYear?: boolean;
  isDiscoverable?: boolean;
  allowCallsFrom?: 'everyone_matched' | 'unlocked_only' | 'nobody';
}

export interface StudentVerificationRecord {
  id: number;
  userId: number;
  university?: string;
  registrationNumber: string;
  institutionalEmail: string | null;
  schoolOrFaculty: string;
  course: string;
  yearOfStudy: number;
  ageConfirmed18Plus: boolean;
  status: 'pending' | 'approved' | 'rejected';
  reviewerNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface MatchSummary {
  matchId: number;
  status: 'active' | 'disconnected';
  createdAt: string;
  conversationId: number;
  isPermanentlyUnlocked: boolean;
  myHasPaid: boolean;
  myOutgoingCount: number;
  conversationFreeMessagesUsed?: number;
  freeQuotaLimit: number;
  unreadCount: number;
  lastMessage: {
    id: number;
    senderId: number;
    body: string;
    createdAt: string;
  } | null;
  partner: StudentProfile;
}

export interface MessagingState {
  allowed: boolean;
  reason?: string;
  requiresPayment: boolean;
  waitingForPartnerPayment: boolean;
  remainingFreeMessages: number;
}

export interface PrivateMessage {
  id: number;
  conversationId: number;
  senderId: number;
  messageType?: 'text' | 'audio';
  body: string;
  audioDataUrl?: string | null;
  audioDurationSec?: number | null;
  deliveryStatus: 'sent' | 'delivered' | 'read';
  readAt: string | null;
  createdAt: string;
}

export interface CallSignalPacket {
  event:
    | 'call:offer'
    | 'call:answer'
    | 'call:ice'
    | 'call:hangup'
    | 'call:reject'
    | 'call:missed'
    | 'call:busy'
    | 'call:ringing'
    | 'call:media-state'
    | 'call:error';
  data: {
    conversationId?: number;
    fromUserId?: number;
    callLogId?: number;
    callType?: 'audio' | 'video';
    callerName?: string;
    callerAvatar?: string;
    payload?: any;
    reason?: string;
  };
  timestamp?: string;
}

export interface CallLogItem {
  id: number;
  conversationId: number;
  callerId: number;
  calleeId: number;
  callType: 'audio' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'declined' | 'missed' | 'failed';
  endReason?: string | null;
  startedAt: string;
  connectedAt?: string | null;
  endedAt?: string | null;
  durationSec: number;
}

export interface StoryItem {
  id: number;
  userId: number;
  mediaType: 'image' | 'video' | 'text';
  mediaUrl: string | null;
  caption: string;
  accentTone: 'burgundy' | 'rose' | 'ink';
  expiresAt: string;
  createdAt: string;
  viewedByMe: boolean;
  viewsCount: number;
  author: StudentProfile;
}

export interface PostCommentItem {
  id: number;
  postId: number;
  userId: number;
  body: string;
  createdAt: string;
  authorName: string;
  authorAvatar: string;
}

export interface SocialPostItem {
  id: number;
  userId: number;
  caption: string;
  mediaType: 'none' | 'image' | 'video';
  mediaUrl: string | null;
  sharedPostId: number | null;
  sharedPost: {
    id: number;
    caption: string;
    mediaType: 'none' | 'image' | 'video';
    mediaUrl: string | null;
    createdAt: string;
    author: StudentProfile;
  } | null;
  shareCount: number;
  createdAt: string;
  author: StudentProfile;
  reactionsTotal: number;
  reactionCounts: Record<string, number>;
  myReaction: string | null;
  commentsCount: number;
  comments: PostCommentItem[];
}

export interface IncomingLikeItem {
  likedAt: string;
  profile: StudentProfile;
}

export interface ConversationDetail {
  conversation: {
    id: number;
    matchId: number;
    matchStatus: 'active' | 'disconnected';
    isPermanentlyUnlocked: boolean;
    freeMessagesUsed: number;
    freeQuotaLimit: number;
    unlockedByUserId?: number | null;
    unlockedAt: string | null;
    isBlocked: boolean;
  };
  partner: StudentProfile | null;
  myCounter: {
    outgoingCount: number;
    conversationFreeMessagesUsed?: number;
    freeQuotaLimit: number;
    remainingFreeMessages: number;
    hasPaid: boolean;
    partnerHasPaid?: boolean;
  };
  messagingState: MessagingState;
  messages: PrivateMessage[];
  hasMoreMessages?: boolean;
}

export interface PaymentTransaction {
  id: number;
  reference: string;
  provider?: 'kcb_buni_ipn' | 'daraja_stk';
  paybillNumber?: string;
  accountNumber?: string | null;
  submittedReceiptCode?: string | null;
  checkoutRequestId: string | null;
  mpesaReceiptNumber: string | null;
  conversationId: number;
  matchId: number;
  userId?: number;
  payerEmail?: string | null;
  payerName?: string | null;
  amountKes: number;
  phoneNumberMasked: string;
  environment: 'sandbox' | 'production';
  status: 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded';
  resultDesc: string | null;
  refundReason?: string | null;
  verifiedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  userId: number;
  type: string;
  title: string;
  body: string;
  relatedEntityId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface AdminStats {
  totalUsers: number;
  activeUsers?: number;
  verifiedUsers: number;
  pendingVerifications: number;
  suspendedUsers: number;
  activeMatches: number;
  unlockedConversations: number;
  openReports: number;
  totalReports?: number;
  successfulPaymentsCount: number;
  grossRevenueKes: number;
  refundedCount: number;
  refundedKes: number;
  unmatchedIpnCount?: number;
}

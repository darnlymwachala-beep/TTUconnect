import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Users
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name'),
  passwordHash: text('password_hash'),
  dateOfBirth: text('date_of_birth').notNull(),
  age: integer('age').notNull(),
  role: text('role').notNull().default('student'), // 'student' | 'admin' | 'super_admin'
  status: text('status').notNull().default('active'), // 'active' | 'suspended' | 'deleted'
  verificationStatus: text('verification_status').notNull().default('pending'), // 'pending' | 'verified' | 'rejected'
  privacyConsentAt: timestamp('privacy_consent_at'),
  termsAcceptedAt: timestamp('terms_accepted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Sessions
export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ]
);

// 3. Password Resets
export const passwordResets = pgTable('password_resets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 4. Student Verifications
export const studentVerifications = pgTable('student_verifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  university: text('university').notNull().default('Taita Taveta University'),
  registrationNumber: text('registration_number').notNull(),
  institutionalEmail: text('institutional_email'),
  schoolOrFaculty: text('school_or_faculty').notNull(),
  course: text('course').notNull(),
  yearOfStudy: integer('year_of_study').notNull(),
  ageConfirmed18Plus: boolean('age_confirmed_18_plus').notNull().default(false),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  reviewerNotes: text('reviewer_notes'),
  reviewedBy: integer('reviewed_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Profiles
export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  displayName: text('display_name').notNull(),
  age: integer('age').notNull(),
  gender: text('gender').notNull().default('Prefer not to say'),
  location: text('location').notNull().default('Voi Campus, Taita Taveta'),
  course: text('course').notNull(),
  yearOfStudy: integer('year_of_study').notNull(),
  avatarUrl: text('avatar_url').notNull(),
  bio: text('bio').notNull(),
  interests: jsonb('interests').$type<string[]>().notNull().default([]),
  preferredConnections: jsonb('preferred_connections')
    .$type<string[]>()
    .notNull()
    .default([]),
  additionalPhotos: jsonb('additional_photos')
    .$type<string[]>()
    .notNull()
    .default([]),
  showAge: boolean('show_age').notNull().default(true),
  showGender: boolean('show_gender').notNull().default(true),
  showLocation: boolean('show_location').notNull().default(true),
  showCourse: boolean('show_course').notNull().default(true),
  showYear: boolean('show_year').notNull().default(true),
  isDiscoverable: boolean('is_discoverable').notNull().default(true),
  allowCallsFrom: text('allow_calls_from').notNull().default('everyone_matched'), // 'everyone_matched' | 'unlocked_only' | 'nobody'
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Likes / Passes
export const likes = pgTable(
  'likes',
  {
    id: serial('id').primaryKey(),
    fromUserId: integer('from_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    toUserId: integer('to_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    decision: text('decision').notNull(), // 'like' | 'pass'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('likes_from_to_unique_idx').on(table.fromUserId, table.toUserId),
    index('likes_to_user_decision_idx').on(table.toUserId, table.decision),
  ]
);

// 7. Matches
export const matches = pgTable(
  'matches',
  {
    id: serial('id').primaryKey(),
    userLowId: integer('user_low_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userHighId: integer('user_high_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('active'), // 'active' | 'disconnected'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    reconnectedAt: timestamp('reconnected_at'),
  },
  (table) => [
    uniqueIndex('matches_user_pair_unique_idx').on(
      table.userLowId,
      table.userHighId
    ),
    index('matches_status_created_idx').on(table.status, table.createdAt),
  ]
);

// 8. Conversations
export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    userLowId: integer('user_low_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userHighId: integer('user_high_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    freeMessagesUsed: integer('free_messages_used').notNull().default(0),
    freeQuotaLimit: integer('free_quota_limit').notNull().default(5),
    isPermanentlyUnlocked: boolean('is_permanently_unlocked')
      .notNull()
      .default(false),
    unlockedByUserId: integer('unlocked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    unlockedAt: timestamp('unlocked_at'),
    lastMessageAt: timestamp('last_message_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_users_idx').on(table.userLowId, table.userHighId),
  ]
);

// 9. Messages
export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    messageType: text('message_type').notNull().default('text'), // 'text' | 'audio'
    body: text('body').notNull(),
    audioDataUrl: text('audio_data_url'),
    audioDurationSec: integer('audio_duration_sec'),
    deliveryStatus: text('delivery_status').notNull().default('sent'), // 'sent' | 'delivered' | 'read'
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_conv_created_idx').on(table.conversationId, table.createdAt),
    index('messages_conv_sender_status_idx').on(
      table.conversationId,
      table.senderId,
      table.deliveryStatus
    ),
  ]
);

// 10. Participant Message Counters
export const participantMessageCounters = pgTable(
  'participant_message_counters',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    outgoingCount: integer('outgoing_count').notNull().default(0),
    freeQuotaLimit: integer('free_quota_limit').notNull().default(5),
    hasPaid: boolean('has_paid').notNull().default(false),
    paidAt: timestamp('paid_at'),
  },
  (table) => [
    uniqueIndex('participant_counter_conv_user_unique_idx').on(
      table.conversationId,
      table.userId
    ),
  ]
);

// 11. Payment Transactions
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    provider: text('provider').notNull().default('kcb_buni_ipn'), // 'kcb_buni_ipn' | 'daraja_stk'
    paybillNumber: text('paybill_number').notNull().default('522522'),
    accountNumber: text('account_number'),
    submittedReceiptCode: text('submitted_receipt_code'),
    payerPhone: text('payer_phone'),
    merchantRequestId: text('merchant_request_id'),
    checkoutRequestId: text('checkout_request_id').unique(),
    mpesaReceiptNumber: text('mpesa_receipt_number').unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userLowId: integer('user_low_id').notNull(),
    userHighId: integer('user_high_id').notNull(),
    amountKes: integer('amount_kes').notNull(),
    phoneNumberMasked: text('phone_number_masked').notNull(),
    environment: text('environment').notNull(), // 'sandbox' | 'production'
    status: text('status').notNull().default('pending'), // 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded'
    resultCode: integer('result_code'),
    resultDesc: text('result_desc'),
    callbackPayload: jsonb('callback_payload').$type<Record<string, unknown>>(),
    refundReason: text('refund_reason'),
    refundedBy: integer('refunded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    refundedAt: timestamp('refunded_at'),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_tx_user_status_idx').on(table.userId, table.status),
    index('payment_tx_conv_user_idx').on(table.conversationId, table.userId),
  ]
);

// 12. KCB BUNI IPN Events (Idempotent webhook ledger & reconciliation)
export const kcbIpnEvents = pgTable('kcb_ipn_events', {
  id: serial('id').primaryKey(),
  transactionReference: text('transaction_reference').notNull().unique(),
  requestId: text('request_id'),
  channelCode: text('channel_code'),
  timestamp: text('timestamp'),
  transactionAmount: text('transaction_amount').notNull(),
  amountKes: integer('amount_kes').notNull(),
  currency: text('currency').notNull(),
  customerReference: text('customer_reference'),
  customerName: text('customer_name'),
  customerMobileNumberMasked: text('customer_mobile_number_masked'),
  customerMobileHash: text('customer_mobile_hash'),
  narration: text('narration'),
  creditAccountIdentifier: text('credit_account_identifier'),
  organizationShortCode: text('organization_short_code'),
  tillNumber: text('till_number'),
  signatureVerified: boolean('signature_verified').notNull().default(false),
  reconciledTransactionId: integer('reconciled_transaction_id').references(
    () => paymentTransactions.id,
    { onDelete: 'set null' }
  ),
  reconciliationStatus: text('reconciliation_status')
    .notNull()
    .default('unmatched'), // 'unmatched' | 'matched' | 'ignored_mismatch'
  rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 13. Payment Entitlements (keyed by unique user pair)
export const paymentEntitlements = pgTable(
  'payment_entitlements',
  {
    id: serial('id').primaryKey(),
    userLowId: integer('user_low_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userHighId: integer('user_high_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userLowPaid: boolean('user_low_paid').notNull().default(false),
    userHighPaid: boolean('user_high_paid').notNull().default(false),
    userLowTxId: integer('user_low_tx_id').references(
      () => paymentTransactions.id,
      { onDelete: 'set null' }
    ),
    userHighTxId: integer('user_high_tx_id').references(
      () => paymentTransactions.id,
      { onDelete: 'set null' }
    ),
    isFullyUnlocked: boolean('is_fully_unlocked').notNull().default(false),
    unlockedAt: timestamp('unlocked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('entitlements_pair_unique_idx').on(
      table.userLowId,
      table.userHighId
    ),
  ]
);

// 14. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // 'new_match' | 'new_message' | 'payment_confirmed' | 'payment_failed' | 'conversation_unlocked' | 'account_verified' | 'account_rejected'
    title: text('title').notNull(),
    body: text('body').notNull(),
    relatedEntityId: integer('related_entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_read_created_idx').on(
      table.userId,
      table.isRead,
      table.createdAt
    ),
  ]
);

// 15. Reports
export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reporterId: integer('reporter_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  reportedUserId: integer('reported_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  conversationId: integer('conversation_id').references(() => conversations.id, {
    onDelete: 'set null',
  }),
  messageId: integer('message_id').references(() => messages.id, {
    onDelete: 'set null',
  }),
  reason: text('reason').notNull(),
  details: text('details'),
  status: text('status').notNull().default('open'), // 'open' | 'reviewing' | 'resolved_action_taken' | 'dismissed'
  reviewedBy: integer('reviewed_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  resolutionNotes: text('resolution_notes'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 16. Blocks
export const blocks = pgTable(
  'blocks',
  {
    id: serial('id').primaryKey(),
    blockerId: integer('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedUserId: integer('blocked_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('blocks_pair_unique_idx').on(
      table.blockerId,
      table.blockedUserId
    ),
  ]
);

// 17. Administrator Accounts
export const administratorAccounts = pgTable('administrator_accounts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  adminRole: text('admin_role').notNull().default('moderator'), // 'super_admin' | 'moderator'
  pinHash: text('pin_hash').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  lastVerifiedAt: timestamp('last_verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 18. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('audit_logs_created_idx').on(table.createdAt)]
);

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, {
    fields: [users.id],
    references: [profiles.userId],
  }),
  verification: one(studentVerifications, {
    fields: [users.id],
    references: [studentVerifications.userId],
  }),
  adminAccount: one(administratorAccounts, {
    fields: [users.id],
    references: [administratorAccounts.userId],
  }),
  notifications: many(notifications),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, {
    fields: [profiles.userId],
    references: [users.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  match: one(matches, {
    fields: [conversations.matchId],
    references: [matches.id],
  }),
  messages: many(messages),
  counters: many(participantMessageCounters),
}));

// 19. Stories (24h campus updates)
export const stories = pgTable(
  'stories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    mediaType: text('media_type').notNull().default('image'), // 'image' | 'video' | 'text'
    mediaUrl: text('media_url'),
    caption: text('caption').notNull().default(''),
    accentTone: text('accent_tone').notNull().default('burgundy'), // 'burgundy' | 'rose' | 'ink'
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('stories_expires_created_idx').on(table.expiresAt, table.createdAt),
  ]
);

// 20. Story Views
export const storyViews = pgTable(
  'story_views',
  {
    id: serial('id').primaryKey(),
    storyId: integer('story_id')
      .references(() => stories.id, { onDelete: 'cascade' })
      .notNull(),
    viewerId: integer('viewer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    viewedAt: timestamp('viewed_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('story_views_story_viewer_unique_idx').on(
      table.storyId,
      table.viewerId
    ),
  ]
);

// 21. Social Posts
export const posts = pgTable(
  'posts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    caption: text('caption').notNull().default(''),
    mediaType: text('media_type').notNull().default('none'), // 'none' | 'image' | 'video'
    mediaUrl: text('media_url'),
    sharedPostId: integer('shared_post_id'),
    shareCount: integer('share_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('posts_created_at_idx').on(table.createdAt)]
);

// 22. Post Reactions & Likes
export const postReactions = pgTable(
  'post_reactions',
  {
    id: serial('id').primaryKey(),
    postId: integer('post_id')
      .references(() => posts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    reactionType: text('reaction_type').notNull().default('like'), // 'like' | 'love' | 'spark' | 'laugh' | 'clap'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('post_reactions_post_user_unique_idx').on(
      table.postId,
      table.userId
    ),
  ]
);

// 23. Post Comments
export const postComments = pgTable(
  'post_comments',
  {
    id: serial('id').primaryKey(),
    postId: integer('post_id')
      .references(() => posts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('post_comments_post_created_idx').on(table.postId, table.createdAt),
  ]
);

// 24. Private Call Session Metadata (No audio/video recordings; participant-only visibility)
export const callLogs = pgTable(
  'call_logs',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    callerId: integer('caller_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    calleeId: integer('callee_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    callType: text('call_type').notNull().default('audio'), // 'audio' | 'video'
    status: text('status').notNull().default('ringing'), // 'ringing' | 'active' | 'ended' | 'declined' | 'missed' | 'failed'
    endReason: text('end_reason'),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    connectedAt: timestamp('connected_at'),
    endedAt: timestamp('ended_at'),
    durationSec: integer('duration_sec').notNull().default(0),
  },
  (table) => [
    index('call_logs_conv_started_idx').on(table.conversationId, table.startedAt),
  ]
);

// 25. Persistent Media Assets (profile photos, stories, posts stored securely in Cloud SQL)
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: serial('id').primaryKey(),
    storageKey: text('storage_key').notNull().unique(),
    ownerUserId: integer('owner_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    purpose: text('purpose').notNull().default('profile_photo'), // 'profile_photo' | 'story' | 'post'
    mimeType: text('mime_type').notNull(), // 'image/jpeg' | 'image/png' | 'image/webp'
    byteSize: integer('byte_size').notNull(),
    dataBase64: text('data_base64').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('media_assets_owner_idx').on(table.ownerUserId)]
);

// 26. Platform Settings (singleton configuration managed by SUPER_ADMIN)
export const platformSettings = pgTable('platform_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  autoApproveCompleteRegistrations: boolean('auto_approve_complete_registrations')
    .notNull()
    .default(true),
  discoveryEnabled: boolean('discovery_enabled').notNull().default(true),
  freeMessagesPerStudent: integer('free_messages_per_student')
    .notNull()
    .default(5),
  unlockFeeKes: integer('unlock_fee_kes').notNull().default(20),
  maxProfilePhotos: integer('max_profile_photos').notNull().default(5),
  maintenanceBanner: text('maintenance_banner').notNull().default(''),
  updatedBy: integer('updated_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 27. System Events & Error Log (tracked for SUPER_ADMIN visibility)
export const systemEvents = pgTable(
  'system_events',
  {
    id: serial('id').primaryKey(),
    level: text('level').notNull().default('info'), // 'info' | 'warn' | 'error'
    source: text('source').notNull(),
    message: text('message').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>(),
    userId: integer('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('system_events_created_idx').on(table.createdAt)]
);

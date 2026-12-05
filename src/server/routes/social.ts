import { Router } from 'express';
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  blocks,
  notifications,
  postComments,
  postReactions,
  posts,
  profiles,
  stories,
  storyViews,
  users,
} from '../../db/schema.ts';
import { validateSafeImageUrl, validateSafeVideoDataUrl } from '../domain.ts';
import { AuthRequest, requireAuth, requireVerifiedStudent } from '../middleware.ts';
import { createRateLimiter } from '../rateLimit.ts';
import { broadcastToUser } from '../ws.ts';
import { formatPublicProfile } from './discovery.ts';

const router = Router();

const socialLimiter = createRateLimiter({
  name: 'social',
  windowMs: 60 * 1000,
  maxRequests: 50,
  keyGenerator: (req) => String((req as AuthRequest).currentUser?.id || req.ip),
});

async function getBlockedUserSet(myId: number): Promise<Set<number>> {
  const blockRows = await db
    .select({ blockerId: blocks.blockerId, blockedUserId: blocks.blockedUserId })
    .from(blocks)
    .where(or(eq(blocks.blockerId, myId), eq(blocks.blockedUserId, myId)));

  const blocked = new Set<number>();
  for (const b of blockRows) {
    blocked.add(b.blockerId === myId ? b.blockedUserId : b.blockerId);
  }
  return blocked;
}

// GET /api/social/feed — Active 24h stories + campus social posts feed
router.get('/feed', requireAuth, async (req: AuthRequest, res) => {
  try {
    const myId = req.currentUser!.id;
    const rawLimit = Number(req.query.limit ?? 20);
    const rawOffset = Number(req.query.offset ?? 0);
    const postLimit = Number.isFinite(rawLimit)
      ? Math.min(50, Math.max(1, Math.floor(rawLimit)))
      : 20;
    const postOffset = Number.isFinite(rawOffset)
      ? Math.max(0, Math.floor(rawOffset))
      : 0;
    const blockedIds = await getBlockedUserSet(myId);
    const now = new Date();

    // 1. Load active stories (not expired, active & verified authors, not blocked)
    const storyRows = await db
      .select({
        story: stories,
        profile: profiles,
        userStatus: users.status,
        userVerified: users.verificationStatus,
      })
      .from(stories)
      .innerJoin(users, eq(stories.userId, users.id))
      .innerJoin(profiles, eq(stories.userId, profiles.userId))
      .where(
        and(
          gt(stories.expiresAt, now),
          eq(users.status, 'active'),
          eq(users.verificationStatus, 'verified')
        )
      )
      .orderBy(desc(stories.createdAt))
      .limit(80);

    const visibleStories = storyRows.filter(
      (r) => !blockedIds.has(r.story.userId)
    );

    const storyIds = visibleStories.map((s) => s.story.id);
    const viewedStorySet = new Set<number>();
    const storyViewCounts = new Map<number, number>();
    if (storyIds.length > 0) {
      const views = await db
        .select({ storyId: storyViews.storyId, viewerId: storyViews.viewerId })
        .from(storyViews)
        .where(inArray(storyViews.storyId, storyIds));

      for (const v of views) {
        storyViewCounts.set(v.storyId, (storyViewCounts.get(v.storyId) || 0) + 1);
        if (v.viewerId === myId) viewedStorySet.add(v.storyId);
      }
    }

    const formattedStories = visibleStories.map((r) => ({
      id: r.story.id,
      userId: r.story.userId,
      mediaType: r.story.mediaType,
      mediaUrl: r.story.mediaUrl,
      caption: r.story.caption,
      accentTone: r.story.accentTone,
      expiresAt: r.story.expiresAt,
      createdAt: r.story.createdAt,
      viewedByMe: viewedStorySet.has(r.story.id),
      viewsCount: storyViewCounts.get(r.story.id) || 0,
      author: formatPublicProfile(r.profile),
    }));

    // 2. Load posts feed (paginated)
    const postRows = await db
      .select({
        post: posts,
        profile: profiles,
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .innerJoin(profiles, eq(posts.userId, profiles.userId))
      .where(
        and(
          eq(users.status, 'active'),
          eq(users.verificationStatus, 'verified')
        )
      )
      .orderBy(desc(posts.createdAt), desc(posts.id))
      .limit(postLimit + 1)
      .offset(postOffset);

    const hasMorePosts = postRows.length > postLimit;
    const pagedPostRows = hasMorePosts ? postRows.slice(0, postLimit) : postRows;
    const visiblePosts = pagedPostRows.filter((r) => !blockedIds.has(r.post.userId));
    const postIds = visiblePosts.map((p) => p.post.id);

    const reactionsByPost = new Map<
      number,
      { total: number; counts: Record<string, number>; myReaction: string | null }
    >();
    const commentsByPost = new Map<
      number,
      Array<{
        id: number;
        postId: number;
        userId: number;
        body: string;
        createdAt: Date;
        authorName: string;
        authorAvatar: string;
      }>
    >();

    if (postIds.length > 0) {
      const rxRows = await db
        .select()
        .from(postReactions)
        .where(inArray(postReactions.postId, postIds));

      for (const rx of rxRows) {
        if (blockedIds.has(rx.userId)) continue;
        const entry = reactionsByPost.get(rx.postId) || {
          total: 0,
          counts: {},
          myReaction: null,
        };
        entry.total += 1;
        entry.counts[rx.reactionType] = (entry.counts[rx.reactionType] || 0) + 1;
        if (rx.userId === myId) entry.myReaction = rx.reactionType;
        reactionsByPost.set(rx.postId, entry);
      }

      const commentRows = await db
        .select({
          comment: postComments,
          displayName: profiles.displayName,
          avatarUrl: profiles.avatarUrl,
        })
        .from(postComments)
        .innerJoin(users, eq(postComments.userId, users.id))
        .innerJoin(profiles, eq(postComments.userId, profiles.userId))
        .where(and(inArray(postComments.postId, postIds), eq(users.status, 'active')))
        .orderBy(asc(postComments.createdAt));

      for (const row of commentRows) {
        if (blockedIds.has(row.comment.userId)) continue;
        const list = commentsByPost.get(row.comment.postId) || [];
        list.push({
          id: row.comment.id,
          postId: row.comment.postId,
          userId: row.comment.userId,
          body: row.comment.body,
          createdAt: row.comment.createdAt,
          authorName: row.displayName,
          authorAvatar: row.avatarUrl,
        });
        commentsByPost.set(row.comment.postId, list);
      }
    }

    // Resolve shared posts cleanly
    const sharedPostIds = visiblePosts
      .map((p) => p.post.sharedPostId)
      .filter((id): id is number => Boolean(id));
    const sharedPostMap = new Map<number, any>();
    if (sharedPostIds.length > 0) {
      const sharedRows = await db
        .select({
          post: posts,
          profile: profiles,
        })
        .from(posts)
        .innerJoin(users, eq(posts.userId, users.id))
        .innerJoin(profiles, eq(posts.userId, profiles.userId))
        .where(and(inArray(posts.id, sharedPostIds), eq(users.status, 'active')));

      for (const s of sharedRows) {
        if (!blockedIds.has(s.post.userId)) {
          sharedPostMap.set(s.post.id, {
            id: s.post.id,
            caption: s.post.caption,
            mediaType: s.post.mediaType,
            mediaUrl: s.post.mediaUrl,
            createdAt: s.post.createdAt,
            author: formatPublicProfile(s.profile),
          });
        }
      }
    }

    const formattedPosts = visiblePosts.map((r) => {
      const rx = reactionsByPost.get(r.post.id) || {
        total: 0,
        counts: {},
        myReaction: null,
      };
      const allComments = commentsByPost.get(r.post.id) || [];
      return {
        id: r.post.id,
        userId: r.post.userId,
        caption: r.post.caption,
        mediaType: r.post.mediaType,
        mediaUrl: r.post.mediaUrl,
        sharedPostId: r.post.sharedPostId,
        sharedPost: r.post.sharedPostId ? sharedPostMap.get(r.post.sharedPostId) || null : null,
        shareCount: r.post.shareCount,
        createdAt: r.post.createdAt,
        author: formatPublicProfile(r.profile),
        reactionsTotal: rx.total,
        reactionCounts: rx.counts,
        myReaction: rx.myReaction,
        commentsCount: allComments.length,
        comments: allComments,
      };
    });

    return res.json({
      stories: formattedStories,
      posts: formattedPosts,
      hasMorePosts,
    });
  } catch (err) {
    console.error('Social feed error:', err);
    return res.status(500).json({ error: 'Unable to load social feed.' });
  }
});

// POST /api/social/stories — Create a 24h story (image, video, or text highlight)
router.post('/stories', requireAuth, requireVerifiedStudent, socialLimiter, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      mediaType: z.enum(['image', 'video', 'text']).default('image'),
      mediaUrl: z.string().optional().nullable(),
      caption: z.string().trim().max(260).optional().default(''),
      accentTone: z.enum(['burgundy', 'rose', 'ink']).optional().default('burgundy'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid story payload.' });
    }

    const { mediaType, mediaUrl, caption, accentTone } = parsed.data;
    if (mediaType === 'text' && !caption.trim()) {
      return res.status(400).json({ error: 'Please write a short caption for your story.' });
    }
    if (mediaType === 'image' && (!mediaUrl || !validateSafeImageUrl(mediaUrl))) {
      return res.status(400).json({ error: 'Story image must be a valid JPEG, PNG, or WebP under 1.8 MB.' });
    }
    if (mediaType === 'video' && (!mediaUrl || !validateSafeVideoDataUrl(mediaUrl))) {
      return res.status(400).json({ error: 'Story video must be a short MP4 or WebM clip under 3.2 MB.' });
    }

    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const [created] = await db
      .insert(stories)
      .values({
        userId: req.currentUser!.id,
        mediaType,
        mediaUrl: mediaType === 'text' ? null : mediaUrl!.trim(),
        caption: caption.trim(),
        accentTone,
        expiresAt,
      })
      .returning();

    return res.status(201).json({ story: created });
  } catch (err) {
    console.error('Create story error:', err);
    return res.status(500).json({ error: 'Unable to publish story.' });
  }
});

// POST /api/social/stories/:id/view
router.post('/stories/:id/view', requireAuth, async (req: AuthRequest, res) => {
  try {
    const storyId = Number(req.params.id);
    if (!Number.isInteger(storyId) || storyId <= 0) {
      return res.status(400).json({ error: 'Invalid story ID.' });
    }
    await db
      .insert(storyViews)
      .values({ storyId, viewerId: req.currentUser!.id })
      .onConflictDoNothing();
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Unable to mark story viewed.' });
  }
});

// DELETE /api/social/stories/:id
router.delete('/stories/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const storyId = Number(req.params.id);
    if (!Number.isInteger(storyId) || storyId <= 0) {
      return res.status(400).json({ error: 'Invalid story ID.' });
    }
    const deleted = await db
      .delete(stories)
      .where(and(eq(stories.id, storyId), eq(stories.userId, req.currentUser!.id)))
      .returning({ id: stories.id });

    if (deleted.length === 0) {
      return res.status(404).json({ error: 'Story not found or not owned by you.' });
    }
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Unable to delete story.' });
  }
});

// POST /api/social/posts — Create a campus post (text, photo, or video)
router.post('/posts', requireAuth, requireVerifiedStudent, socialLimiter, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      caption: z.string().trim().max(1000).optional().default(''),
      mediaType: z.enum(['none', 'image', 'video']).default('none'),
      mediaUrl: z.string().optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid post submission.' });
    }

    const { caption, mediaType, mediaUrl } = parsed.data;
    if (mediaType === 'none' && !caption.trim()) {
      return res.status(400).json({ error: 'Write a campus update or attach a photo/video.' });
    }
    if (mediaType === 'image' && (!mediaUrl || !validateSafeImageUrl(mediaUrl))) {
      return res.status(400).json({ error: 'Post photo must be a valid JPEG, PNG, or WebP under 1.8 MB.' });
    }
    if (mediaType === 'video' && (!mediaUrl || !validateSafeVideoDataUrl(mediaUrl))) {
      return res.status(400).json({ error: 'Post video must be a valid MP4 or WebM clip under 3.2 MB.' });
    }

    const [created] = await db
      .insert(posts)
      .values({
        userId: req.currentUser!.id,
        caption: caption.trim(),
        mediaType,
        mediaUrl: mediaType === 'none' ? null : mediaUrl!.trim(),
      })
      .returning();

    return res.status(201).json({ post: created });
  } catch (err) {
    console.error('Create post error:', err);
    return res.status(500).json({ error: 'Unable to publish post.' });
  }
});

// POST /api/social/posts/:id/react — Toggle or switch reaction ('like' | 'love' | 'spark' | 'laugh' | 'clap')
router.post('/posts/:id/react', requireAuth, requireVerifiedStudent, socialLimiter, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const schema = z.object({
      reactionType: z.enum(['like', 'love', 'spark', 'laugh', 'clap']).default('like'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
      return res.status(400).json({ error: 'Invalid reaction request.' });
    }

    const myId = req.currentUser!.id;
    const [targetPost] = await db
      .select({ id: posts.id, userId: posts.userId })
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);

    if (!targetPost) {
      return res.status(404).json({ error: 'Post not found.' });
    }

    const [existing] = await db
      .select()
      .from(postReactions)
      .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, myId)))
      .limit(1);

    let activeReaction: string | null = parsed.data.reactionType;
    if (existing && existing.reactionType === parsed.data.reactionType) {
      await db.delete(postReactions).where(eq(postReactions.id, existing.id));
      activeReaction = null;
    } else if (existing) {
      await db
        .update(postReactions)
        .set({ reactionType: parsed.data.reactionType })
        .where(eq(postReactions.id, existing.id));
    } else {
      await db.insert(postReactions).values({
        postId,
        userId: myId,
        reactionType: parsed.data.reactionType,
      });

      if (targetPost.userId !== myId) {
        const [myProfile] = await db
          .select({ displayName: profiles.displayName })
          .from(profiles)
          .where(eq(profiles.userId, myId))
          .limit(1);
        await db.insert(notifications).values({
          userId: targetPost.userId,
          type: 'post_reaction',
          title: 'New Post Reaction',
          body: `${myProfile?.displayName || 'A TTU student'} reacted to your campus post.`,
        });
        broadcastToUser(targetPost.userId, 'notification:new', { type: 'post_reaction' });
      }
    }

    return res.json({ ok: true, myReaction: activeReaction });
  } catch (err) {
    console.error('React post error:', err);
    return res.status(500).json({ error: 'Unable to update reaction.' });
  }
});

// POST /api/social/posts/:id/comments
router.post('/posts/:id/comments', requireAuth, requireVerifiedStudent, socialLimiter, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const schema = z.object({
      body: z.string().trim().min(1, 'Comment cannot be empty.').max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
      return res.status(400).json({ error: 'Please write a valid comment.' });
    }

    const myId = req.currentUser!.id;
    const [targetPost] = await db
      .select({ id: posts.id, userId: posts.userId })
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);
    if (!targetPost) {
      return res.status(404).json({ error: 'Post not found.' });
    }

    const [created] = await db
      .insert(postComments)
      .values({
        postId,
        userId: myId,
        body: parsed.data.body,
      })
      .returning();

    if (targetPost.userId !== myId) {
      const [myProfile] = await db
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, myId))
        .limit(1);
      await db.insert(notifications).values({
        userId: targetPost.userId,
        type: 'post_comment',
        title: 'New Comment on Your Post',
        body: `${myProfile?.displayName || 'A TTU student'} commented on your post.`,
      });
      broadcastToUser(targetPost.userId, 'notification:new', { type: 'post_comment' });
    }

    return res.status(201).json({ comment: created });
  } catch (err) {
    console.error('Comment post error:', err);
    return res.status(500).json({ error: 'Unable to post comment.' });
  }
});

// POST /api/social/posts/:id/share
router.post('/posts/:id/share', requireAuth, requireVerifiedStudent, socialLimiter, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const schema = z.object({
      caption: z.string().trim().max(400).optional().default(''),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!Number.isInteger(postId) || postId <= 0 || !parsed.success) {
      return res.status(400).json({ error: 'Invalid share request.' });
    }

    const myId = req.currentUser!.id;
    const [orig] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
    if (!orig) {
      return res.status(404).json({ error: 'Original post not found.' });
    }

    const created = await db.transaction(async (tx) => {
      await tx
        .update(posts)
        .set({ shareCount: sql`${posts.shareCount} + 1` })
        .where(eq(posts.id, postId));

      const [repost] = await tx
        .insert(posts)
        .values({
          userId: myId,
          caption: parsed.data.caption || 'Shared a campus update',
          mediaType: 'none',
          sharedPostId: orig.sharedPostId || orig.id,
        })
        .returning();

      return repost;
    });

    return res.status(201).json({ post: created });
  } catch (err) {
    console.error('Share post error:', err);
    return res.status(500).json({ error: 'Unable to share post.' });
  }
});

// DELETE /api/social/posts/:id
router.delete('/posts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return res.status(400).json({ error: 'Invalid post ID.' });
    }
    const deleted = await db
      .delete(posts)
      .where(and(eq(posts.id, postId), eq(posts.userId, req.currentUser!.id)))
      .returning({ id: posts.id });

    if (deleted.length === 0) {
      return res.status(404).json({ error: 'Post not found or not owned by you.' });
    }
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Unable to delete post.' });
  }
});

export default router;

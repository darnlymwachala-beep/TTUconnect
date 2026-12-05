import { useEffect, useState } from 'react';
import {
  Plus,
  Heart,
  MessageSquare,
  Share2,
  Image as ImageIcon,
  Film,
  Send,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  Smile,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { isSupportedImageFile, uploadImageWithProgress } from '../lib/imageUpload';
import { SocialPostItem, StoryItem, StudentProfile } from '../types/ttu';
import { Avatar } from './Avatar';
import { StudentProfileModal } from './StudentProfileModal';

interface HomeViewProps {
  currentUserId: number;
  currentProfile: StudentProfile | null;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  wsTick: number;
  onOpenDiscover: () => void;
  onOpenProfile: () => void;
}

const REACTIONS: Array<{ key: 'like' | 'love' | 'spark' | 'laugh' | 'clap'; label: string }> = [
  { key: 'like', label: 'Like' },
  { key: 'love', label: 'Love' },
  { key: 'spark', label: 'Spark' },
  { key: 'laugh', label: 'Haha' },
  { key: 'clap', label: 'Respect' },
];

export function HomeView({
  currentUserId,
  currentProfile,
  verificationStatus,
  wsTick,
  onOpenDiscover,
  onOpenProfile,
}: HomeViewProps) {
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [posts, setPosts] = useState<SocialPostItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Composer state
  const [caption, setCaption] = useState('');
  const [mediaType, setMediaType] = useState<'none' | 'image' | 'video'>('none');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);

  // Duplicate-submit guards
  const [reactingPostId, setReactingPostId] = useState<number | null>(null);
  const [submittingCommentPostId, setSubmittingCommentPostId] = useState<number | null>(null);
  const [sharingPostId, setSharingPostId] = useState<number | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<number | null>(null);
  const [deletingStoryId, setDeletingStoryId] = useState<number | null>(null);

  // Story composer modal
  const [showStoryComposer, setShowStoryComposer] = useState(false);
  const [storyMediaType, setStoryMediaType] = useState<'image' | 'video' | 'text'>('text');
  const [storyMediaUrl, setStoryMediaUrl] = useState<string | null>(null);
  const [storyCaption, setStoryCaption] = useState('');
  const [storyTone, setStoryTone] = useState<'burgundy' | 'rose' | 'ink'>('burgundy');
  const [publishingStory, setPublishingStory] = useState(false);

  // Story viewer modal
  const [activeStoryIndex, setActiveStoryIndex] = useState<number | null>(null);

  // Comments & reactions state
  const [openCommentsPostId, setOpenCommentsPostId] = useState<number | null>(null);
  const [commentDraftByPost, setCommentDraftByPost] = useState<Record<number, string>>({});
  const [reactionPickerPostId, setReactionPickerPostId] = useState<number | null>(null);

  // Inspected profile modal
  const [viewedProfile, setViewedProfile] = useState<StudentProfile | null>(null);

  async function loadFeed(appendOffset = 0) {
    setError(null);
    if (appendOffset > 0) {
      setLoadingMore(true);
    }
    try {
      const res = await apiRequest<{
        stories: StoryItem[];
        posts: SocialPostItem[];
        hasMorePosts?: boolean;
      }>(`/api/social/feed?limit=20&offset=${appendOffset}`);
      if (appendOffset === 0) {
        setStories(res.stories);
        setPosts(res.posts);
      } else {
        setPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...res.posts.filter((p) => !seen.has(p.id))];
        });
      }
      setHasMorePosts(Boolean(res.hasMorePosts));
    } catch (err: any) {
      setError(err.message || 'Unable to load campus feed.');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    loadFeed(0);
  }, [wsTick]);

  async function handleSelectPostMedia(file: File | null, target: 'post' | 'story') {
    if (!file) return;
    setError(null);
    const isImage = isSupportedImageFile(file);
    const isVideo = ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);

    if (!isImage && !isVideo) {
      setError('Unsupported file type. Upload JPG/PNG/WEBP photos or MP4/WebM short videos.');
      return;
    }

    if (isImage) {
      try {
        const uploaded = await uploadImageWithProgress({
          file,
          endpoint: '/api/media/upload',
          purpose: target === 'post' ? 'post' : 'story',
        });
        if (target === 'post') {
          setMediaType('image');
          setMediaUrl(uploaded.url);
        } else {
          setStoryMediaType('image');
          setStoryMediaUrl(uploaded.url);
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to upload photo.');
      }
      return;
    }

    if (file.size > 3_200_000) {
      setError('Video clip must be under 3.2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      if (target === 'post') {
        setMediaType('video');
        setMediaUrl(reader.result);
      } else {
        setStoryMediaType('video');
        setStoryMediaUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handlePublishPost(e: React.FormEvent) {
    e.preventDefault();
    if (posting) return;
    if (!caption.trim() && mediaType === 'none') {
      setError('Write an update or attach a photo or video first.');
      return;
    }
    setPosting(true);
    setError(null);
    try {
      await apiRequest('/api/social/posts', {
        method: 'POST',
        body: JSON.stringify({
          caption: caption.trim(),
          mediaType,
          mediaUrl,
        }),
      });
      setCaption('');
      setMediaType('none');
      setMediaUrl(null);
      await loadFeed();
      setFeedback('Campus update published.');
    } catch (err: any) {
      setError(err.message || 'Unable to publish post.');
    } finally {
      setPosting(false);
    }
  }

  async function handlePublishStory(e: React.FormEvent) {
    e.preventDefault();
    if (publishingStory) return;
    setPublishingStory(true);
    setError(null);
    try {
      await apiRequest('/api/social/stories', {
        method: 'POST',
        body: JSON.stringify({
          mediaType: storyMediaType,
          mediaUrl: storyMediaType === 'text' ? null : storyMediaUrl,
          caption: storyCaption.trim(),
          accentTone: storyTone,
        }),
      });
      setShowStoryComposer(false);
      setStoryCaption('');
      setStoryMediaUrl(null);
      setStoryMediaType('text');
      await loadFeed();
      setFeedback('Your 24-hour campus story is live.');
    } catch (err: any) {
      setError(err.message || 'Unable to publish story.');
    } finally {
      setPublishingStory(false);
    }
  }

  async function openStory(idx: number) {
    setActiveStoryIndex(idx);
    const story = stories[idx];
    if (story && !story.viewedByMe) {
      apiRequest(`/api/social/stories/${story.id}/view`, { method: 'POST' })
        .then(() => {
          setStories((prev) =>
            prev.map((s) => (s.id === story.id ? { ...s, viewedByMe: true } : s))
          );
        })
        .catch(() => {});
    }
  }

  async function handleDeleteStory(storyId: number) {
    if (deletingStoryId === storyId) return;
    setDeletingStoryId(storyId);
    try {
      await apiRequest(`/api/social/stories/${storyId}`, { method: 'DELETE' });
      setActiveStoryIndex(null);
      await loadFeed(0);
    } catch (err: any) {
      setError(err.message || 'Unable to delete story.');
    } finally {
      setDeletingStoryId(null);
    }
  }

  async function handleReact(
    postId: number,
    reactionType: 'like' | 'love' | 'spark' | 'laugh' | 'clap'
  ) {
    if (reactingPostId === postId) return;
    setReactionPickerPostId(null);
    setReactingPostId(postId);
    try {
      await apiRequest(`/api/social/posts/${postId}/react`, {
        method: 'POST',
        body: JSON.stringify({ reactionType }),
      });
      await loadFeed(0);
    } catch (err: any) {
      setError(err.message || 'Unable to react.');
    } finally {
      setReactingPostId(null);
    }
  }

  async function handleAddComment(e: React.FormEvent, postId: number) {
    e.preventDefault();
    if (submittingCommentPostId === postId) return;
    const body = (commentDraftByPost[postId] || '').trim();
    if (!body) return;
    setSubmittingCommentPostId(postId);
    try {
      await apiRequest(`/api/social/posts/${postId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setCommentDraftByPost((prev) => ({ ...prev, [postId]: '' }));
      await loadFeed(0);
    } catch (err: any) {
      setError(err.message || 'Unable to post comment.');
    } finally {
      setSubmittingCommentPostId(null);
    }
  }

  async function handleSharePost(postId: number) {
    if (sharingPostId === postId) return;
    setSharingPostId(postId);
    try {
      await apiRequest(`/api/social/posts/${postId}/share`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadFeed(0);
      setFeedback('Shared to your campus feed.');
    } catch (err: any) {
      setError(err.message || 'Unable to share post.');
    } finally {
      setSharingPostId(null);
    }
  }

  async function handleDeletePost(postId: number) {
    if (deletingPostId === postId) return;
    setDeletingPostId(postId);
    try {
      await apiRequest(`/api/social/posts/${postId}`, { method: 'DELETE' });
      await loadFeed(0);
    } catch (err: any) {
      setError(err.message || 'Unable to delete post.');
    } finally {
      setDeletingPostId(null);
    }
  }

  const activeStory = activeStoryIndex !== null ? stories[activeStoryIndex] || null : null;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {verificationStatus !== 'verified' && (
        <div className="rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#1C1014]">
              Complete Your Profile to Unlock Campus Posting &amp; Discovery
            </h2>
            <p className="text-xs text-[#5C474E] mt-1">
              Add your remaining student details and at least 1 photograph for instant automatic approval.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenProfile}
            className="min-h-[44px] px-4 rounded-xl bg-[#7A1230] text-white text-xs font-semibold shrink-0"
          >
            Complete Profile
          </button>
        </div>
      )}

      {/* Stories Strip */}
      <section className="bg-white border border-[#F2DCE3] rounded-3xl p-4 sm:p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-bold text-[#1C1014]">Campus Stories</h2>
          <button
            type="button"
            onClick={onOpenDiscover}
            className="text-xs font-semibold text-[#7A1230] hover:underline"
          >
            Browse Discover &rarr;
          </button>
        </div>

        <div className="flex items-start gap-3.5 overflow-x-auto no-scrollbar pb-1">
          {verificationStatus === 'verified' && (
            <button
              type="button"
              onClick={() => setShowStoryComposer(true)}
              className="flex flex-col items-center gap-1.5 shrink-0 w-[68px] group"
            >
              <div className="w-16 h-16 rounded-2xl bg-[#FFF7F9] border-2 border-dashed border-[#7A1230]/50 group-hover:border-[#7A1230] flex items-center justify-center relative">
                {currentProfile?.avatarUrl ? (
                  <img
                    src={currentProfile.avatarUrl}
                    alt="Your story"
                    className="w-full h-full object-cover rounded-[14px] opacity-80"
                  />
                ) : null}
                <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#7A1230] text-white flex items-center justify-center border-2 border-white">
                  <Plus className="w-3.5 h-3.5" />
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[#1C1014] truncate w-full text-center">
                Your Story
              </span>
            </button>
          )}

          {stories.map((story, idx) => (
            <button
              key={story.id}
              type="button"
              onClick={() => openStory(idx)}
              className="flex flex-col items-center gap-1.5 shrink-0 w-[68px]"
            >
              <div
                className={`w-16 h-16 rounded-2xl p-[2.5px] ${
                  story.viewedByMe
                    ? 'bg-[#E7C9D2]'
                    : 'bg-gradient-to-tr from-[#7A1230] via-[#C2255C] to-[#F9A8D4]'
                }`}
              >
                <div className="w-full h-full rounded-[13px] bg-white p-[2px] overflow-hidden">
                  {story.mediaType === 'image' && story.mediaUrl ? (
                    <img
                      src={story.mediaUrl}
                      alt={story.author.displayName}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover rounded-[10px]"
                    />
                  ) : (
                    <div className="w-full h-full rounded-[10px] bg-[#7A1230] text-white flex items-center justify-center text-xs font-bold">
                      {story.author.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>
              </div>
              <span className="text-[11px] font-medium text-[#1C1014] truncate w-full text-center">
                {story.author.displayName}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Post Composer */}
      {verificationStatus === 'verified' && (
        <form
          onSubmit={handlePublishPost}
          className="bg-white border border-[#F2DCE3] rounded-3xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-start gap-3">
            <Avatar
              src={currentProfile?.avatarUrl}
              name={currentProfile?.displayName || 'TTU'}
              sizeClass="w-10 h-10 text-xs"
            />
            <textarea
              rows={2}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Share a campus update, study session invite, or photo..."
              className="flex-1 px-3.5 py-2.5 rounded-2xl bg-[#FFF7F9] border border-[#F2DCE3] text-sm text-[#1C1014] placeholder:text-[#8A737B] focus:outline-none focus:border-[#7A1230] resize-none"
            />
          </div>

          {mediaUrl && (
            <div className="relative rounded-2xl overflow-hidden border border-[#F2DCE3] bg-black/5">
              {mediaType === 'video' ? (
                <video src={mediaUrl} controls className="w-full max-h-72 object-contain bg-black" />
              ) : (
                <img src={mediaUrl} alt="Upload preview" className="w-full max-h-72 object-cover" />
              )}
              <button
                type="button"
                onClick={() => {
                  setMediaType('none');
                  setMediaUrl(null);
                }}
                aria-label="Remove attachment"
                className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <label className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#F2DCE3] bg-[#FFF7F9] hover:border-[#7A1230] text-xs font-semibold text-[#5C474E] inline-flex items-center gap-1.5 cursor-pointer">
                <ImageIcon className="w-4 h-4 text-[#7A1230]" />
                <span>Photo</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleSelectPostMedia(e.target.files?.[0] || null, 'post')}
                />
              </label>
              <label className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#F2DCE3] bg-[#FFF7F9] hover:border-[#7A1230] text-xs font-semibold text-[#5C474E] inline-flex items-center gap-1.5 cursor-pointer">
                <Film className="w-4 h-4 text-[#7A1230]" />
                <span>Video</span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  className="hidden"
                  onChange={(e) => handleSelectPostMedia(e.target.files?.[0] || null, 'post')}
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={posting || (!caption.trim() && mediaType === 'none')}
              className="min-h-[42px] px-5 rounded-xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{posting ? 'Posting...' : 'Post'}</span>
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div className="rounded-2xl border border-[#F3C6D6] bg-[#FCE7F3]/50 px-4 py-2.5 text-xs text-[#6B102E] flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Feed Stream */}
      {loading ? (
        <div className="rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-8 text-center text-sm text-[#5C474E]">
          Loading campus updates...
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-8 text-center text-sm text-[#5C474E]">
          No posts yet. Share the first campus moment above!
        </div>
      ) : (
        <div className="space-y-5">
          {posts.map((post) => {
            const isMine = post.userId === currentUserId;
            const commentsOpen = openCommentsPostId === post.id;
            return (
              <article
                key={post.id}
                className="bg-white border border-[#F2DCE3] rounded-3xl overflow-hidden"
              >
                {/* Author Header */}
                <div className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setViewedProfile(post.author)}
                    className="flex items-center gap-3 text-left min-w-0 group"
                  >
                    <Avatar src={post.author.avatarUrl} name={post.author.displayName} />
                    <div className="min-w-0">
                      <p className="font-display text-sm font-bold text-[#1C1014] group-hover:text-[#7A1230] truncate">
                        {post.author.displayName}
                        {post.author.age !== null ? `, ${post.author.age}` : ''}
                      </p>
                      <p className="text-[11px] text-[#8A737B] truncate">
                        {[
                          post.author.course,
                          post.author.yearOfStudy ? `Year ${post.author.yearOfStudy}` : null,
                          new Date(post.createdAt).toLocaleDateString(),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>

                  {isMine && (
                    <button
                      type="button"
                      disabled={deletingPostId === post.id}
                      onClick={() => handleDeletePost(post.id)}
                      aria-label="Delete post"
                      className="min-w-[38px] min-h-[38px] rounded-xl text-[#8A737B] hover:text-[#DC2626] flex items-center justify-center disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Caption */}
                {post.caption && (
                  <p className="px-4 sm:px-5 pb-3 text-sm text-[#1C1014] leading-relaxed whitespace-pre-wrap">
                    {post.caption}
                  </p>
                )}

                {/* Media */}
                {post.mediaType === 'image' && post.mediaUrl && (
                  <div className="bg-[#FFF7F9]">
                    <img
                      src={post.mediaUrl}
                      alt={`Post by ${post.author.displayName}`}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full max-h-[460px] object-cover"
                    />
                  </div>
                )}

                {post.mediaType === 'video' && post.mediaUrl && (
                  <div className="bg-black">
                    <video
                      src={post.mediaUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[440px] object-contain"
                    />
                  </div>
                )}

                {/* Shared Post Preview */}
                {post.sharedPost && (
                  <div className="mx-4 sm:mx-5 mb-3 rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] overflow-hidden">
                    <div className="p-3 flex items-center gap-2.5">
                      <Avatar
                        src={post.sharedPost.author.avatarUrl}
                        name={post.sharedPost.author.displayName}
                        sizeClass="w-8 h-8 text-[11px]"
                      />
                      <span className="text-xs font-bold text-[#1C1014]">
                        {post.sharedPost.author.displayName}
                      </span>
                    </div>
                    {post.sharedPost.caption && (
                      <p className="px-3 pb-2.5 text-xs text-[#5C474E]">
                        {post.sharedPost.caption}
                      </p>
                    )}
                    {post.sharedPost.mediaType === 'image' && post.sharedPost.mediaUrl && (
                      <img
                        src={post.sharedPost.mediaUrl}
                        alt="Shared update"
                        loading="lazy"
                        decoding="async"
                        className="w-full max-h-60 object-cover"
                      />
                    )}
                  </div>
                )}

                {/* Engagement Bar */}
                <div className="px-4 sm:px-5 py-3 border-t border-[#F2DCE3] flex items-center justify-between gap-2 relative">
                  <div className="flex items-center gap-1 sm:gap-2">
                    <div className="relative">
                      <button
                        type="button"
                        disabled={reactingPostId === post.id}
                        onClick={() => handleReact(post.id, (post.myReaction as any) || 'like')}
                        className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                          post.myReaction
                            ? 'bg-[#FCE7F3] text-[#7A1230]'
                            : 'text-[#5C474E] hover:bg-[#FFF7F9]'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${post.myReaction ? 'fill-[#7A1230]' : ''}`} />
                        <span className="tabular-nums">
                          {post.myReaction ? post.myReaction : 'Like'}
                          {post.reactionsTotal > 0 ? ` · ${post.reactionsTotal}` : ''}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Choose reaction"
                        onClick={() =>
                          setReactionPickerPostId((cur) => (cur === post.id ? null : post.id))
                        }
                        className="ml-1 min-h-[40px] px-2 rounded-xl text-xs text-[#8A737B] hover:bg-[#FFF7F9] inline-flex items-center"
                      >
                        <Smile className="w-4 h-4" />
                      </button>

                      {reactionPickerPostId === post.id && (
                        <div className="absolute bottom-12 left-0 z-20 bg-white border border-[#F2DCE3] rounded-2xl shadow-lg p-1.5 flex items-center gap-1">
                          {REACTIONS.map((rx) => (
                            <button
                              key={rx.key}
                              type="button"
                              disabled={reactingPostId === post.id}
                              onClick={() => handleReact(post.id, rx.key)}
                              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                                post.myReaction === rx.key
                                  ? 'bg-[#7A1230] text-white'
                                  : 'hover:bg-[#FFF7F9] text-[#1C1014]'
                              }`}
                            >
                              {rx.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setOpenCommentsPostId((cur) => (cur === post.id ? null : post.id))
                      }
                      className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#5C474E] hover:bg-[#FFF7F9] inline-flex items-center gap-1.5"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span className="tabular-nums">
                        {post.commentsCount > 0 ? post.commentsCount : 'Comment'}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={sharingPostId === post.id}
                    onClick={() => handleSharePost(post.id)}
                    className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#5C474E] hover:bg-[#FFF7F9] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Share2 className="w-4 h-4" />
                    <span className="tabular-nums">
                      Share{post.shareCount > 0 ? ` · ${post.shareCount}` : ''}
                    </span>
                  </button>
                </div>

                {/* Comments Drawer */}
                {commentsOpen && (
                  <div className="px-4 sm:px-5 py-3.5 bg-[#FFF7F9] border-t border-[#F2DCE3] space-y-3">
                    {post.comments.length === 0 ? (
                      <p className="text-xs text-[#8A737B]">
                        No comments yet. Be the first to reply!
                      </p>
                    ) : (
                      <div className="space-y-2.5 max-h-56 overflow-y-auto">
                        {post.comments.map((c) => (
                          <div key={c.id} className="flex items-start gap-2.5">
                            <Avatar
                              src={c.authorAvatar}
                              name={c.authorName}
                              sizeClass="w-7 h-7 text-[10px]"
                            />
                            <div className="flex-1 bg-white border border-[#F2DCE3] rounded-2xl px-3 py-2">
                              <p className="text-xs font-bold text-[#1C1014]">{c.authorName}</p>
                              <p className="text-xs text-[#5C474E] mt-0.5">{c.body}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {verificationStatus === 'verified' && (
                      <form
                        onSubmit={(e) => handleAddComment(e, post.id)}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={commentDraftByPost[post.id] || ''}
                          onChange={(e) =>
                            setCommentDraftByPost((prev) => ({
                              ...prev,
                              [post.id]: e.target.value,
                            }))
                          }
                          placeholder="Write a comment..."
                          className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-white border border-[#E7C9D2] text-xs focus:outline-none focus:border-[#7A1230]"
                        />
                        <button
                          type="submit"
                          disabled={
                            submittingCommentPostId === post.id ||
                            !(commentDraftByPost[post.id] || '').trim()
                          }
                          className="min-h-[40px] px-3.5 rounded-xl bg-[#7A1230] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {submittingCommentPostId === post.id ? 'Sending...' : 'Reply'}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {hasMorePosts && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadFeed(posts.length)}
                className="min-h-[44px] px-6 rounded-2xl border border-[#E7C9D2] bg-white hover:border-[#7A1230] text-xs font-semibold text-[#7A1230] disabled:opacity-50"
              >
                {loadingMore ? 'Loading more updates...' : 'Load more campus updates'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Story Composer Modal */}
      {showStoryComposer && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handlePublishStory}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 space-y-4 border border-[#F2DCE3]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#1C1014]">
                Publish 24-Hour Campus Story
              </h3>
              <button
                type="button"
                onClick={() => setShowStoryComposer(false)}
                className="w-9 h-9 rounded-xl border border-[#F2DCE3] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['text', 'image', 'video'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setStoryMediaType(t)}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold border capitalize ${
                    storyMediaType === t
                      ? 'bg-[#7A1230] text-white border-[#7A1230]'
                      : 'bg-[#FFF7F9] text-[#5C474E] border-[#F2DCE3]'
                  }`}
                >
                  {t === 'text' ? 'Text Card' : t}
                </button>
              ))}
            </div>

            {storyMediaType !== 'text' && (
              <label className="block rounded-2xl border-2 border-dashed border-[#E7C9D2] bg-[#FFF7F9] p-5 text-center cursor-pointer hover:border-[#7A1230]">
                <span className="text-xs font-semibold text-[#7A1230]">
                  {storyMediaUrl
                    ? 'Media selected — tap to replace'
                    : storyMediaType === 'video'
                      ? 'Select short MP4 or WebM video clip (under 3.2 MB)'
                      : 'Select JPEG, PNG, or WebP photograph'}
                </span>
                <input
                  type="file"
                  accept={
                    storyMediaType === 'video'
                      ? 'video/mp4,video/webm,video/quicktime'
                      : 'image/jpeg,image/png,image/webp'
                  }
                  className="hidden"
                  onChange={(e) => handleSelectPostMedia(e.target.files?.[0] || null, 'story')}
                />
              </label>
            )}

            {storyMediaType === 'text' && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#5C474E] font-semibold">Card tone:</span>
                {(['burgundy', 'rose', 'ink'] as const).map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    onClick={() => setStoryTone(tone)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize border ${
                      storyTone === tone
                        ? 'border-[#7A1230] bg-[#FCE7F3] text-[#7A1230]'
                        : 'border-[#F2DCE3] text-[#5C474E]'
                    }`}
                  >
                    {tone}
                  </button>
                ))}
              </div>
            )}

            <textarea
              rows={3}
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="Write your story caption..."
              className="w-full px-3.5 py-2.5 rounded-2xl border border-[#E7C9D2] text-sm"
            />

            <button
              type="submit"
              disabled={publishingStory}
              className="w-full min-h-[46px] rounded-2xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-sm font-semibold"
            >
              {publishingStory ? 'Publishing...' : 'Share Story'}
            </button>
          </form>
        </div>
      )}

      {/* Full-Screen Story Viewer */}
      {activeStory && activeStoryIndex !== null && (
        <div className="fixed inset-0 z-50 bg-[#1C1014] text-white flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <button
              type="button"
              onClick={() => {
                setViewedProfile(activeStory.author);
                setActiveStoryIndex(null);
              }}
              className="flex items-center gap-2.5 text-left"
            >
              <Avatar
                src={activeStory.author.avatarUrl}
                name={activeStory.author.displayName}
                sizeClass="w-9 h-9 text-xs"
              />
              <div>
                <p className="text-sm font-bold">{activeStory.author.displayName}</p>
                <p className="text-[11px] text-white/70">
                  {new Date(activeStory.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
            </button>
            <div className="flex items-center gap-2">
              {activeStory.userId === currentUserId && (
                <button
                  type="button"
                  onClick={() => handleDeleteStory(activeStory.id)}
                  className="min-h-[38px] px-3 rounded-xl bg-white/10 text-xs font-semibold"
                >
                  Delete
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveStoryIndex(null)}
                aria-label="Close story"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 relative flex items-center justify-center p-4 overflow-hidden">
            {activeStory.mediaType === 'image' && activeStory.mediaUrl ? (
              <img
                src={activeStory.mediaUrl}
                alt={activeStory.caption || activeStory.author.displayName}
                className="max-h-full max-w-full rounded-2xl object-contain"
              />
            ) : activeStory.mediaType === 'video' && activeStory.mediaUrl ? (
              <video
                src={activeStory.mediaUrl}
                controls
                autoPlay
                playsInline
                className="max-h-full max-w-full rounded-2xl"
              />
            ) : (
              <div
                className={`w-full max-w-md aspect-[3/4] rounded-3xl p-8 flex items-center justify-center text-center ${
                  activeStory.accentTone === 'rose'
                    ? 'bg-gradient-to-br from-[#C2255C] to-[#7A1230]'
                    : activeStory.accentTone === 'ink'
                      ? 'bg-gradient-to-br from-[#2B171D] to-[#7A1230]'
                      : 'bg-gradient-to-br from-[#7A1230] to-[#4A081C]'
                }`}
              >
                <p className="font-display text-2xl font-bold leading-snug">
                  {activeStory.caption}
                </p>
              </div>
            )}

            {activeStoryIndex > 0 && (
              <button
                type="button"
                aria-label="Previous story"
                onClick={() => openStory(activeStoryIndex - 1)}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 flex items-center justify-center"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {activeStoryIndex < stories.length - 1 && (
              <button
                type="button"
                aria-label="Next story"
                onClick={() => openStory(activeStoryIndex + 1)}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 flex items-center justify-center"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {activeStory.caption && activeStory.mediaType !== 'text' && (
            <div className="px-6 py-4 bg-black/40 text-center text-sm">
              {activeStory.caption}
            </div>
          )}
        </div>
      )}

      {viewedProfile && (
        <StudentProfileModal
          profile={viewedProfile}
          onClose={() => setViewedProfile(null)}
        />
      )}
    </div>
  );
}

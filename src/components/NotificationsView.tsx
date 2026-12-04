import { Bell, CheckCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { NotificationItem } from '../types/ttu';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onRefresh: () => void;
  onOpenConversation: (conversationId: number) => void;
}

export function NotificationsView({
  notifications,
  onRefresh,
  onOpenConversation,
}: NotificationsViewProps) {
  async function handleMarkAllRead() {
    await apiRequest('/api/safety/notifications/read-all', { method: 'POST' });
    onRefresh();
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1014]">
            Notifications
          </h2>
          <p className="text-xs text-[#5C474E]">
            Private message contents are never exposed in notification alerts.
          </p>
        </div>
        {notifications.some((n) => !n.isRead) && (
          <button
            type="button"
            onClick={handleMarkAllRead}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E7C9D2] bg-white hover:border-[#7A1230] text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1.5"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-8 text-center text-sm text-[#5C474E]">
          You have no notifications yet.
        </div>
      ) : (
        <div className="bg-white border border-[#F2DCE3] rounded-3xl divide-y divide-[#F2DCE3] overflow-hidden">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`p-4 sm:p-5 flex items-start justify-between gap-4 ${
                !n.isRead ? 'bg-[#FFF7F9]' : ''
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#1C1014]">{n.title}</p>
                  <p className="text-xs text-[#5C474E] mt-0.5 leading-relaxed">{n.body}</p>
                  <p className="text-[11px] text-[#8A737B] mt-1 tabular-nums">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
              {n.relatedEntityId && (
                <button
                  type="button"
                  onClick={() => onOpenConversation(n.relatedEntityId!)}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E7C9D2] text-xs font-semibold text-[#7A1230] hover:bg-[#FCE7F3]/50 shrink-0"
                >
                  Open
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

# CBBS owner navigation unread count

The owner workspace's notification link displays an aggregate unread count from the owner-only `cbbs_owner_unread_notification_count()` RPC. It returns only a scalar total for internal transactional notifications, never notification IDs, summaries, payloads or recipient information.

The shared client component reuses the existing `cbbs.owner.session.v1` session, refreshes an expired token, and hides the count when the owner session is absent or access cannot be verified. It refreshes on page focus/visibility and every 60 seconds. The badge displays a maximum of `99+` while its accessible label retains the exact aggregate count.

The link appears in the quick-navigation row on all five owner workspace pages. Read acknowledgements remain controlled by the inbox's existing RPCs; the badge is a read-only indicator.

The database test verifies the count before and after individual/bulk acknowledgement and denies access to non-owner and anonymous roles. No production migration or website deployment was performed.

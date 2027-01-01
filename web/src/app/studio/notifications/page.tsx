import { OwnerNotificationInbox } from "./owner-notification-inbox";
import { StudioPageHeading } from "../../studio-page-heading";

export const metadata = { title: "Notifications" };

export default function StudioNotificationsPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Messages"
        title="Notifications"
        intro="Read booking, training and payment alerts in one place. Marking a message as read does not change any booking or payment."
      />
      <OwnerNotificationInbox />
    </section>
  );
}

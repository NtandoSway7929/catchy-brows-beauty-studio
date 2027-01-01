import { StudioPageHeading } from "../../studio-page-heading";
import { OwnerTrainingWorkspace } from "./owner-training-workspace";

export const metadata = { title: "Training" };

export default function StudioTrainingPage() {
  return (
    <section className="section content-page studio-page">
      <StudioPageHeading
        label="Training and events"
        title="Training"
        intro="Manage your training courses and dates, reply to training enquiries and confirm student seats."
      />
      <OwnerTrainingWorkspace />
    </section>
  );
}

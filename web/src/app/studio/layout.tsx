import { ReactNode } from "react";
import { StudioAuthGate } from "./studio-auth-gate";
import { StudioShell } from "./studio-shell";

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <StudioShell>
      <StudioAuthGate>{children}</StudioAuthGate>
    </StudioShell>
  );
}

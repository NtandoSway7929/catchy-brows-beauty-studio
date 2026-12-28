import { ReactNode } from "react";
import { StudioAuthGate } from "./studio-auth-gate";

export default function StudioLayout({ children }: { children: ReactNode }) {
  return <StudioAuthGate>{children}</StudioAuthGate>;
}

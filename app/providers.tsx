"use client";

import { ReactNode } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthGate>{children}</AuthGate>
      <KeyboardShortcuts />
    </>
  );
}

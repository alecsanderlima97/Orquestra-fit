"use client";

import { ReactNode } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { PwaServiceWorker } from "@/components/pwa/install-app";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthGate>{children}</AuthGate>
      <KeyboardShortcuts />
      <PwaServiceWorker />
    </>
  );
}

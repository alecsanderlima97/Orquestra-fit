"use client";

import { ReactNode } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { PwaInstallPrompt } from "@/components/pwa/pwa-install-prompt";
import { PwaInstallProvider } from "@/components/pwa/pwa-install-context";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <PwaInstallProvider>
      <AuthGate>{children}</AuthGate>
      <PwaInstallPrompt />
      <KeyboardShortcuts />
    </PwaInstallProvider>
  );
}

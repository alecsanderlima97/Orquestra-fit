"use client";

import { useEffect } from "react";

// Atalhos globais de teclado:
//  Esc → fecha a janela/painel aberto mais recente (clica no botão "Fechar"/"Voltar"/"Cancelar" dele).
//  /   → leva o cursor para a busca visível na tela.
// Janelas que tratam o Esc por conta própria usam data-own-escape.

function isVisible(element: Element) {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden";
}

function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function closeButton(dialog: Element) {
  const byLabel = dialog.querySelector<HTMLElement>('button[aria-label^="Fechar"], button[aria-label^="Voltar"]');
  if (byLabel) return byLabel;
  return [...dialog.querySelectorAll<HTMLElement>("button")].find((button) => /^(fechar|cancelar|voltar)$/i.test(button.textContent?.trim() ?? "")) ?? null;
}

export function KeyboardShortcuts() {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(isVisible);
        const top = dialogs[dialogs.length - 1];
        if (!top || top.closest("[data-own-escape]")) return;
        const button = closeButton(top);
        if (!button) return;
        event.preventDefault();
        button.click();
        return;
      }
      if (event.key === "/" && !isTyping(event.target)) {
        const search = [...document.querySelectorAll<HTMLInputElement>('input[type="search"]')].find(isVisible);
        if (!search) return;
        event.preventDefault();
        search.focus();
        search.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return null;
}

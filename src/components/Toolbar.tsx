// Top toolbar: brand, market session, settings and account.
import { useState } from "preact/hooks";
import { APP_TITLE } from "../constants";
import { store } from "../state";
import { AiSettingsModal } from "./AiSettingsModal";
import { supabase } from "../services/supabase";
import { btn, size } from "./ui";

const iconButton = `${btn.ghost} h-8 w-8`;

export function Toolbar() {
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const isOpen = store.isMarketOpen.value;
  return (
    <>
      <header class="relative z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 md:px-4">
        <div class="flex min-w-0 items-center gap-4">
          <button type="button" onClick={() => store.open(null)} aria-label={`${APP_TITLE}, go to your portfolio`} class="flex items-center gap-2 text-ink">
            <svg class="h-5 w-5 text-ink" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="4" class="stroke-line-strong fill-raised/40" />
              <path d="M7 14l3-3 3 3 4-5" />
              <path d="M14 9h3v3" />
            </svg>
            <span class="text-[0.9375rem] font-semibold tracking-[-0.01em]">{APP_TITLE}</span>
          </button>

          <div
            class="flex items-center gap-1.5 text-xs text-ink-muted"
            title={
              isOpen
                ? "The US markets are open now"
                : "The US markets are closed. Prices show the last close."
            }
          >
            <span class={`h-1.5 w-1.5 rounded-full ${isOpen ? "bg-up" : "bg-ink-faint"}`} aria-hidden="true" />
            <span class="hidden sm:inline">{isOpen ? "Market open" : "Market closed"}</span>
            <span class="sr-only sm:hidden">{isOpen ? "Market open" : "Market closed"}</span>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1 md:gap-1.5">
          <button
            type="button"
            onClick={() => {
              const wasOpen = store.isListOpen.value;
              store.open(null);
              store.isListOpen.value = !wasOpen;
            }}
            class={`${btn.secondary} ${size.md} md:hidden`}
          >
            {store.isListOpen.value ? "Portfolio" : "Stocks"}
          </button>

          <button
            type="button"
            onClick={() => setIsAiSettingsOpen(true)}
            title="Settings"
            aria-label="Settings"
            class={iconButton}
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
          </button>

          {store.user.value ? (
            <div class="flex items-center gap-2 pl-1">
              <span class="hidden max-w-[10rem] truncate text-xs text-ink-muted sm:inline">
                {store.user.value.user_metadata?.username || store.user.value.email?.split("@")[0]}
              </span>
              <button
                type="button"
                onClick={() => supabase.auth.signOut()}
                class={`${btn.secondary} ${size.md}`}
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => (store.isAuthModalOpen.value = true)}
              class={`${btn.secondary} ${size.md} ml-1`}
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <AiSettingsModal isOpen={isAiSettingsOpen} onClose={() => setIsAiSettingsOpen(false)} />
    </>
  );
}

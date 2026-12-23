// Brand and account, at the top of the list, or in a bar where the list isn't on screen.
import { APP_TITLE } from "../constants";
import { store } from "../state";
import { supabase } from "../services/supabase";
import { btn, size } from "./ui";

export function Brand() {
  return (
    <button type="button" onClick={() => store.open(null)} aria-label={`${APP_TITLE}, go to your portfolio`} class="flex items-center gap-2 text-ink">
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m3 17 6-6 4 4 8-8" />
        <path d="M15 7h6v6" />
      </svg>
      <span class="text-[0.9375rem] font-semibold tracking-[-0.01em]">{APP_TITLE}</span>
    </button>
  );
}

export function Account() {
  const user = store.user.value;
  return user ? (
    <button type="button" title={user.user_metadata?.username || user.email} onClick={() => supabase.auth.signOut()} class={`${btn.ghost} ${size.md}`}>
      Sign out
    </button>
  ) : (
    <button type="button" onClick={() => (store.isAuthModalOpen.value = true)} class={`${btn.ghost} ${size.md}`}>
      Sign in
    </button>
  );
}

export function Toolbar() {
  return (
    <header class="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
      <Brand />
      <div class="flex shrink-0 items-center gap-1">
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
        <Account />
      </div>
    </header>
  );
}

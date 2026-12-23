// Whether there's room for the list beside the page. Phones show one at a time.
import { signal } from "@preact/signals";

const wide = typeof window === "undefined" ? null : window.matchMedia("(min-width: 768px)");
export const isWide = signal(wide?.matches ?? true);
wide?.addEventListener("change", (event) => (isWide.value = event.matches));

import { Component, type ComponentChildren } from "preact";
import { btn, size } from "./ui";

/** Keeps a bug on one screen from taking the rest of the app down. Give it a key so moving on clears it. */
export class ErrorBoundary extends Component<{ children: ComponentChildren }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" class="px-4 py-6 sm:px-6">
        <h2 class="text-xl font-semibold text-ink">Something broke on this screen</h2>
        <button type="button" onClick={() => this.setState({ failed: false })} class={`${btn.secondary} ${size.md} mt-4`}>
          Try again
        </button>
      </div>
    );
  }
}

import { useEffect } from "preact/hooks";
import { AuthModal } from "./components/AuthModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ImportDialog } from "./components/ImportDialog";
import { focusSearch, PortfolioView } from "./components/PortfolioView";
import { SharedView } from "./components/SharedView";
import { StatusBar } from "./components/StatusBar";
import { listOrder, StockList } from "./components/StockList";
import { StockView } from "./components/StockView";
import { Toast } from "./components/Toast";
import { Toolbar } from "./components/Toolbar";
import { TradeModal } from "./components/TradeModal";
import { isWide } from "./screen";
import { keepPortfolioFresh } from "./portfolio";
import { keepQuotesFresh } from "./services/keepQuotesFresh";
import { store } from "./state";

function onKeyDown(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  if (event.altKey || event.ctrlKey || event.metaKey || target.closest("input, textarea, [role=dialog]")) return;
  if (event.key === "/") {
    focusSearch();
  } else if (event.key === "j" || event.key === "k") {
    // The portfolio sits above the first stock, as it does on screen
    const screens = [null, ...listOrder.value.map((stock) => stock.symbol)];
    const at = screens.indexOf(store.selectedSymbol.value) + (event.key === "j" ? 1 : -1);
    store.open(screens[(at + screens.length) % screens.length]);
  } else return;
  event.preventDefault();
}

export function App() {
  useEffect(() => {
    const stop = [keepQuotesFresh(), keepPortfolioFresh()];
    window.addEventListener("keydown", onKeyDown);
    return () => {
      stop.forEach((end) => end());
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const stock = store.selectedStock.value;
  const shared = store.shared.value;
  const hasList = isWide.value && !shared;
  return (
    <main class="flex h-[100dvh] w-screen flex-col bg-canvas text-ink antialiased">
      {!hasList && <Toolbar />}
      <div class="flex min-h-0 flex-1">
        {!shared && <StockList />}
        <section class={`min-w-0 flex-1 ${store.isListOpen.value && !stock ? "hidden md:block" : ""}`}>
          <ErrorBoundary key={shared ? "shared" : (stock?.symbol ?? "")}>{shared ? <SharedView move={shared} /> : stock ? <StockView stock={stock} /> : <PortfolioView />}</ErrorBoundary>
        </section>
      </div>
      {!hasList && <StatusBar />}
      <AuthModal />
      <TradeModal isOpen={store.isTradeModalOpen.value} onClose={() => (store.isTradeModalOpen.value = false)} />
      <ImportDialog />
      <Toast />
    </main>
  );
}

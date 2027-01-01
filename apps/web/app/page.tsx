import { ApiStatus } from "@/components/api-status";
import { GlobeView } from "@/components/globe-view";

export default function Page() {
  return (
    <div className="grid h-dvh grid-rows-[auto_1fr] bg-[#f6f4ef] text-stone-900">
      <header className="flex items-baseline justify-between px-8 py-5">
        <h1 className="text-xl font-medium tracking-tight">Flight tracker</h1>
        <ApiStatus />
      </header>
      <main className="min-h-0">
        <GlobeView />
      </main>
    </div>
  );
}

import { Link, Outlet } from "react-router";

import myscribeLogo from "@/assets/myscribe-logo.png";
import { ThemeToggle } from "@/components/ThemeToggle";

export function AppLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <header
        aria-label="App header"
        className="bg-background/95 supports-backdrop-filter:bg-background/60 sticky top-0 z-10 border-b backdrop-blur"
      >
        <div className="flex h-14 items-center justify-between px-6">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-sm font-semibold tracking-tight"
          >
            <img
              src={myscribeLogo}
              alt=""
              aria-hidden="true"
              className="size-6 dark:invert"
            />
            <span>MyScribe</span>
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <div className="flex flex-1 flex-col">
        <Outlet />
      </div>
    </div>
  );
}

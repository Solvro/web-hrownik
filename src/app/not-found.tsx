import type { Metadata } from "next";
import Image from "next/image";

import logoSolvro from "@/assets/logo_solvro.svg";
import { NotFoundState } from "@/components/not-found-state";

const logoSolvroSource = logoSolvro as unknown as string;

export const metadata: Metadata = {
  title: "Nie znaleziono strony | HRownik",
};

export default function NotFound() {
  return (
    <main className="dark:bg-background flex flex-1 flex-col items-center justify-center gap-6 p-4 sm:p-6">
      <div className="flex items-center gap-2 text-lg font-semibold">
        <Image
          src={logoSolvroSource}
          alt=""
          className="size-5 object-contain dark:brightness-0 dark:invert"
        />
        HRownik
      </div>
      <NotFoundState />
    </main>
  );
}

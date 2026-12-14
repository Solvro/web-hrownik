"use client";

import { House, RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function UnexpectedErrorState({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-1 items-center justify-center p-4 sm:p-6">
      <Card className="w-full max-w-md py-0">
        <Empty className="gap-6 px-5 py-9 sm:px-8 sm:py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlert aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle asChild>
              <h1>Nie udało się wyświetlić strony</h1>
            </EmptyTitle>
            <EmptyDescription>
              Spróbuj ponownie. Jeśli problem się powtarza, wróć na stronę
              główną i zgłoś go zarządowi.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={retry}>
              <RotateCcw aria-hidden="true" />
              Spróbuj ponownie
            </Button>
            <Button asChild variant="outline">
              <Link href="/" prefetch={false}>
                <House aria-hidden="true" />
                Wróć na stronę główną
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    </main>
  );
}
